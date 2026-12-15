import { describe, expect, test } from "bun:test";
import { aboutProblem, claudeMd, cloneUrlProblem, nameFromUrl, nameProblem, toKebab } from "./project-rules";

describe("project name", () => {
  test("kebab-case names pass", () => {
    for (const n of ["shop", "my-shop", "shop2", "a1-b2-c3", "ab"]) expect(nameProblem(n)).toBeNull();
  });
  test("everything else is refused with a reason", () => {
    for (const n of ["", "a", "My-Shop", "my_shop", "my shop", "-shop", "shop-", "my--shop", "2shop", "shop.io", "../etc", "shop/x", "a".repeat(41), "shop;rm", "$(id)", "шоп"]) expect(nameProblem(n)).toBeString();
  });
  test("reserved and taken names", () => {
    expect(nameProblem("conductor")).toContain("reserved");
    expect(nameProblem("shop", ["shop"])).toContain("already");
  });
  test("toKebab suggests a valid name", () => {
    expect(toKebab("My Shop 2")).toBe("my-shop-2");
    expect(toKebab("  FieldKit_App!! ")).toBe("field-kit-app");
    expect(toKebab("Café Noir")).toBe("cafe-noir");
    expect(nameProblem(toKebab("Hello, World"))).toBeNull();
    expect(toKebab("x".repeat(60)).length).toBe(40);
  });
});

describe("what it is", () => {
  test("one line of 3 to 140 characters", () => {
    expect(aboutProblem("Shop for bike parts")).toBeNull();
    expect(aboutProblem("  ")).toBeString();
    expect(aboutProblem("a\nb c d")).toBeString();
    expect(aboutProblem("x".repeat(141))).toBeString();
  });
});

describe("clone link", () => {
  test("plain https GitHub links only", () => {
    for (const u of ["https://github.com/owner/repo", "https://github.com/owner/repo.git", "https://github.com/o-w/re.po_1/"]) expect(cloneUrlProblem(u)).toBeNull();
    for (const u of ["", "git@github.com:owner/repo.git", "http://github.com/owner/repo", "https://gitlab.com/owner/repo", "https://github.com/owner", "https://user:pw@github.com/o/r", "https://github.com/o/r --upload-pack=x", "--upload-pack=touch /tmp/x", "https://github.com/o/r/tree/main", "file:///etc", "https://github.com/o/.."])
      expect(cloneUrlProblem(u)).toBeString();
  });
  test("name suggestion", () => {
    expect(nameFromUrl("https://github.com/owner/My_Repo.git")).toBe("my-repo");
  });
});

describe("CLAUDE.md starter", () => {
  test("has purpose, stack and commands", () => {
    const md = claudeMd({ name: "shop", about: "Shop for bike parts.", template: "laravel" });
    for (const part of ["# shop", "## Purpose", "## Stack", "## Commands", "php artisan serve"]) expect(md).toContain(part);
    expect(md).not.toContain(String.fromCharCode(0x2014));
  });
});
