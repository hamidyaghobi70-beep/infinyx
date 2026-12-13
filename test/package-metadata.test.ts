import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const packageManifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  name: string;
  description: string;
};
const packageLock = JSON.parse(readFileSync(new URL("../package-lock.json", import.meta.url), "utf8")) as {
  name: string;
  packages: { "": { name: string } };
};

describe("RINOVYX package identity", () => {
  it("keeps package.json and package-lock root identity synchronized", () => {
    expect(packageManifest.name).toBe("rinovyx");
    expect(packageManifest.description).toBe("RINOVYX AI Business Operating System");
    expect(packageLock.name).toBe(packageManifest.name);
    expect(packageLock.packages[""].name).toBe(packageManifest.name);
  });
});
