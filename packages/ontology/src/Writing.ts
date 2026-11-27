import { Option, Schema } from "effect"
import type { Directory } from "eld/Paths"
import { resolve } from "node:path"
import * as Conventions from "./Conventions.ts"

export const Refusal = Schema.NonEmptyString.pipe(Schema.brand("WritingRefusal"))

export type Refusal = typeof Refusal.Type

export const refusal =
  "Write notes with the write or edit tool, not the shell. They write the note whole and check its shape; a shell redirect, tee, sed -i, touch or script into the vault is refused."

const ShellText = Schema.String.pipe(Schema.brand("ShellText"))

const Quoted = Schema.Boolean.pipe(Schema.brand("ShellQuoted"))

const Token = Schema.TaggedUnion({
  Word: { text: ShellText, quoted: Quoted },
  Operator: { text: ShellText }
})

type Token = typeof Token.Type

const SEPARATORS: ReadonlySet<string> = new Set([";", "&&", "||", "|", "&", "\n", "(", ")"])

const REDIRECTS: ReadonlySet<string> = new Set([">", ">>", ">|", "&>", "&>>"])

const WRITERS: ReadonlySet<string> = new Set(["tee", "touch", "truncate"])

const IN_PLACE: ReadonlySet<string> = new Set(["sed", "gsed", "perl"])

const INTERPRETERS = /^(?:python[\d.]*|node|bun|deno|ruby|perl)$/

const WRITES_FILES = /write_text|writeFile|\.write\(|open\([^)]*['"][wax]b?\+?['"]/

const word = (text: string, quoted: boolean): Token =>
  Token.cases.Word.make({ text: ShellText.make(text), quoted: Quoted.make(quoted) })

const operator = (text: string): Token => Token.cases.Operator.make({ text: ShellText.make(text) })

const heredocEnd = (command: string, from: number, delimiter: string): number => {
  const lines = command.slice(from).split("\n")
  const index = lines.findIndex((line) => line.trim() === delimiter)

  return index === -1 ? command.length : from + lines.slice(0, index + 1).join("\n").length
}

const tokenize = (command: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  const pending: Array<string> = []
  let current = ""
  let quoted = false
  let started = false
  let index = 0

  const flush = () => {
    if (started) tokens.push(word(current, quoted))
    current = ""
    quoted = false
    started = false
  }

  while (index < command.length) {
    const char = command[index] ?? ""
    const rest = command.slice(index)

    if (char === "'" || char === "\"") {
      const close = command.indexOf(char, index + 1)
      const end = close === -1 ? command.length : close

      current += command.slice(index + 1, end)
      quoted = true
      started = true
      index = end + 1
    } else if (char === "\\" && index + 1 < command.length) {
      current += command[index + 1] === "\n" ? "" : command[index + 1]
      started = true
      index += 2
    } else if (char === "#" && !started) {
      const newline = command.indexOf("\n", index)

      index = newline === -1 ? command.length : newline
    } else if (char === "\n") {
      flush()
      tokens.push(operator("\n"))
      index = pending.reduce((at, delimiter) => heredocEnd(command, at, delimiter), index + 1)
      pending.length = 0
    } else if (char === " " || char === "\t") {
      flush()
      index += 1
    } else {
      const op = /^(?:<<-?|&>>|&>|>>|>\||>&|\d*>&?|<|&&|\|\||[;&|()])/.exec(rest)?.[0]

      if (op === undefined || (/^\d/.test(op) && started)) {
        current += char
        started = true
        index += 1
      } else {
        flush()
        const text = op.replace(/^\d+/, "")

        if (text === "<<" || text === "<<-") {
          const delimiter = /^\s*(['"]?)([\w.-]+)\1/.exec(command.slice(index + op.length))

          if (delimiter !== null) {
            pending.push(delimiter[2] ?? "")
            index += op.length + delimiter[0].length
            continue
          }
        }

        tokens.push(operator(text === ">&" && /^\d*>&$/.test(op) ? ">&" : text))
        index += op.length
      }
    }
  }

  flush()

  return tokens
}

const expand = (text: string, quoted: boolean, home: Directory): string =>
  text.replace(/^(?:\$HOME|\$\{HOME\})(?=\/|$)/, home).replace(quoted ? /^$/ : /^~(?=\/|$)/, home)

const commands = (tokens: ReadonlyArray<Token>): ReadonlyArray<ReadonlyArray<Token>> => {
  const all: Array<Array<Token>> = [[]]

  for (const token of tokens) {
    if (Token.guards.Operator(token) && SEPARATORS.has(token.text)) all.push([])
    else all.at(-1)?.push(token)
  }

  return all.filter((each) => each.length > 0)
}

export const throughShell = (
  command: string,
  vault: Directory,
  cwd: Directory,
  home: Directory
): Option.Option<Refusal> => {
  const inVault = (target: string) => Option.isSome(Conventions.within(vault, target))

  let at: string = cwd
  let writes = false

  for (const tokens of commands(tokenize(command))) {
    const targets: Array<string> = []
    const words: Array<{ readonly text: string; readonly quoted: boolean }> = []

    tokens.forEach((token, index) => {
      const previous = tokens[index - 1]
      const after = previous !== undefined && Token.guards.Operator(previous) ? previous.text : ""

      if (!Token.guards.Word(token)) return

      if (REDIRECTS.has(after)) targets.push(resolve(at, expand(token.text, token.quoted, home)))
      else if (after !== "<" && after !== ">&") words.push(token)
    })

    const [name, ...args] = words

    if (name?.text === "cd") {
      at = resolve(at, expand(args[0]?.text ?? home, args[0]?.quoted ?? false, home))

      continue
    }

    const program = name?.text.split("/").at(-1) ?? ""

    const paths = args.filter((arg) => !arg.text.startsWith("-")).map((arg) =>
      resolve(at, expand(arg.text, arg.quoted, home))
    )

    const inPlace = IN_PLACE.has(program) && args.some((arg) => /^(?:-i|-[a-z]*i|--in-place)/.test(arg.text))
    const writer = WRITERS.has(program) || inPlace

    const script = INTERPRETERS.test(program) && WRITES_FILES.test(command)
      && (inVault(at) || command.includes(vault) || /(?:~|\$HOME|\$\{HOME\})\/ontology\b/.test(command))

    writes ||= targets.some(inVault) || (writer && paths.some(inVault)) || script
  }

  return writes ? Option.some(Refusal.make(refusal)) : Option.none()
}
