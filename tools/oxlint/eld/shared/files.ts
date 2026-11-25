import { sep } from "node:path"

const posix = (filename: string): string => filename.split(sep).join("/")

export const isTestFile = (filename: string): boolean => {
  const path = posix(filename)

  return path.includes("/test/") || path.endsWith(".test.ts")
}

export const isPackageSource = (filename: string): boolean => /\/packages\/[^/]+\/src\//.test(posix(filename))
