import { fileURLToPath } from "node:url"
import { Directory } from "./Paths.ts"

export const directory = Directory.make(fileURLToPath(new URL("../skills/eld", import.meta.url)))
