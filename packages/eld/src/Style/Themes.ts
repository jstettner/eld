import type { Theme } from "@earendil-works/pi-coding-agent"
import { fileURLToPath } from "node:url"
import { Directory } from "../Paths.ts"

export const directory = Directory.make(fileURLToPath(new URL("themes", import.meta.url)))

const names: Record<Theme["appearance"], string> = { light: "eld-light", dark: "eld" }

export const choice = `${names.light}/${names.dark}`
