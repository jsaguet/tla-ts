import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";
import { findPackageDirectory, getModuleSpecifier, joinPath } from "../../src/typescript/common-js";
import { getLiveHostProcess } from "../../src/typescript/host-env";
import { compileToJsTla } from "../../src/typescript/spec/compile";
import { getModuleKeys } from "../../src/typescript/spec/module-order";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { getModuleFormat } from "../../src/typescript/spec/resolve";
import { createMemorySystem, type ProgramSystem } from "../../src/typescript/system";

const SEEN = [
  "C:\\shop\\main.ts",
  "C:\\shop\\main.ts",
  "C:\\shop",
  "C:\\shop\\paths.cjs",
  "C:\\shop",
].join();

const MAIN = `import { price } from "./lib/price.ts";
import paths from "./paths.cjs";
const seen = [process.argv[1], import.meta.filename, import.meta.dirname, ...paths].join();
if (seen !== ${JSON.stringify(SEEN)}) throw new Error(seen);
export const total = price;
`;

const FILES = new Map([
  ["/shop/package.json", '{ "name": "shop", "type": "module" }'],
  ["/shop/paths.cjs", "module.exports = [__filename, __dirname];\n"],
  ["/shop/lib/price.ts", "export const price: number = 2;\n"],
  ["/loose.ts", "export const loose = 1;\n"],
]);

const memory = createMemorySystem(FILES, { fileName: "/shop/main.ts", source: MAIN });

const createWindowsSystem = (root: string): ProgramSystem => {
  const getMemoryPath = (path: string) => {
    const slashed = path.replaceAll("\\", "/");
    return slashed.startsWith(root) ? slashed.slice(root.length) : slashed;
  };
  const resolvePath = (path: string) =>
    path === "C:" ? "C:/shop" : `${root}${memory.resolvePath(getMemoryPath(path))}`;
  return {
    ...memory,
    fileExists: (path) => memory.fileExists(getMemoryPath(path)),
    directoryExists: (path) => memory.directoryExists(getMemoryPath(path)),
    getDirectories: (path) => memory.getDirectories(getMemoryPath(path)),
    readDirectory: () => [],
    readFile: (path) => memory.readFile(getMemoryPath(path)),
    realpath: resolvePath,
    resolvePath,
    getNodePath: (path) => path.replaceAll("/", "\\"),
    getCurrentDirectory: () => `${root}/shop`,
    getProcess: getLiveHostProcess,
  };
};

const drive = createWindowsSystem("C:");
const share = createWindowsSystem("//server/share");

it("gives a program on a Windows drive Windows's paths, from the cache too", async () => {
  const runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
  const run = () =>
    check({
      ...compileToJsTla(MAIN, "C:\\shop\\main.ts", runtime, { isModule: true, system: drive }),
      workers: 1,
    });
  expect((await run()).status).toBe("success");
  expect((await run()).status).toBe("success");
});

describe("walk the directories of a Windows path", () => {
  it("stops at the root of a drive or a network share", () => {
    expect(findPackageDirectory(drive, "C:/loose.ts")).toBeUndefined();
    expect(getModuleFormat("C:/loose.ts", "export {};", drive)).toBe("module");
    expect(findPackageDirectory(share, "//server/share/loose.ts")).toBeUndefined();
    expect(getModuleFormat("//server/share/loose.ts", "export {};", share)).toBe("module");
  });

  it("finds the package that holds a file", () => {
    expect(findPackageDirectory(drive, "C:/shop/lib/price.ts")).toBe("C:/shop");
    expect(joinPath("C:/shop/lib", "../main.ts")).toBe("C:/shop/main.ts");
    expect(joinPath("//server/share/lib", "../main.ts")).toBe("//server/share/main.ts");
  });

  it("names a module on another root by its URL", () => {
    expect(getModuleSpecifier("C:/shop/main.ts", "C:/lib/price.ts")).toBe("../lib/price.ts");
    expect(getModuleSpecifier("C:/main.ts", "D:/c#/price.ts")).toBe("file:///D:/c%23/price.ts");
    expect(getModuleSpecifier("C:/main.ts", "//server/share/price.ts")).toBe(
      "file://server/share/price.ts",
    );
  });

  it("gives a module the key that it has on every other machine", () => {
    const getKeys = (root: string, system: ProgramSystem) =>
      getModuleKeys([{ path: `${root}/shop/lib/price.ts` }], system);
    expect(getKeys("C:", drive)).toEqual(getKeys("", memory));
    expect(getKeys("//server/share", share)).toEqual(getKeys("", memory));
  });
});
