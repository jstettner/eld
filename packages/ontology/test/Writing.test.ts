import { describe, expect, it } from "@effect/vitest"
import { Option } from "effect"
import { Directory } from "eld/Paths"
import * as Writing from "../src/Writing.ts"

const home = Directory.make("/Users/someone")

const vault = Directory.make("/Users/someone/ontology")

const refused = (command: string, cwd: Directory = home) =>
  Option.isSome(Writing.throughShell(command, vault, cwd, home))

describe("Writing.throughShell", () => {
  it("refuses a heredoc written into a note", () => {
    expect(refused(`cat > "/Users/someone/ontology/events/Picnic 2026.md" <<'EOF'\n---\ncreated: x\n---\nEOF`)).toBe(
      true
    )
    expect(refused(`cat >> ~/ontology/topics/Garden.md << 'EOF'\n\n## Frost\nEOF`)).toBe(true)
  })

  it("refuses a redirect whose unquoted path splits at a space", () => {
    expect(refused(`cat >> ~/ontology/topics/Review list.md <<'EOF'\n- a sender\nEOF`)).toBe(true)
  })

  it("refuses a relative redirect after cd into the vault", () => {
    expect(refused(`cd ~/ontology/events && cat > "Picnic 2026.md" <<'EOF'\nbody\nEOF`)).toBe(true)
    expect(refused(`echo '- a line' >> "tasks/Call the bank.md"`, vault)).toBe(true)
  })

  it("refuses tee, touch, in-place sed and scripts that write into the vault", () => {
    expect(refused(`printf 'x' | tee -a "$HOME/ontology/topics/List.md"`)).toBe(true)
    expect(refused(`touch ~/ontology/tags/shopping.md`)).toBe(true)
    expect(refused(`sed -i '' 's/open/done/' ~/ontology/tasks/Call.md`)).toBe(true)
    expect(refused(`python3 - <<'EOF'\nopen("/Users/someone/ontology/tasks/Call.md", "w").write("x")\nEOF`)).toBe(true)
  })

  it("allows reading and searching the vault, and writing outside it", () => {
    expect(refused(`rg -i "unsubscribe" ~/ontology -l 2>/dev/null | head`)).toBe(false)
    expect(refused(`cat "/Users/someone/ontology/tasks/Call.md" 2>&1; echo ===`)).toBe(false)
    expect(refused(`grep -c "a > b" ~/ontology/topics/List.md > /tmp/count`)).toBe(false)
    expect(refused(`cd ~/ontology && git log --oneline -5 >&2`)).toBe(false)
    expect(refused(`sed -n '1,40p' ~/ontology/topics/List.md`)).toBe(false)
  })

  it("ignores redirect characters inside a heredoc's body", () => {
    expect(refused(`eld-google mail send --to a@example.com <<'EOF'\n> quoted > ~/ontology/x.md\nEOF`)).toBe(false)
  })
})
