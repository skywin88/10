import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test from "node:test";

type ResolveContext = { parentURL?: string };
type ResolveResult = { url: string; shortCircuit?: boolean };
type NextResolve = (specifier: string, context: ResolveContext) => ResolveResult;
type RegisterHooksFn = (hooks: {
  resolve: (specifier: string, context: ResolveContext, nextResolve: NextResolve) => ResolveResult;
}) => void;

const srcRootUrl = new URL("../src/", import.meta.url).href;
const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooksFn }).registerHooks;
if (registerHooks) {
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.startsWith("@/")) {
        const sub = specifier.slice(2);
        const target = /\.[a-z0-9]+$/i.test(sub) ? `${srcRootUrl}${sub}` : `${srcRootUrl}${sub}.ts`;
        return nextResolve(target, context);
      }
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !/\.[a-z0-9]+$/i.test(specifier)
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      return nextResolve(specifier, context);
    },
  });
}

const { buildRobotsConfig } = await import("../src/app/robots");
const { splitSeoKeywords } = await import("../src/lib/seo");

test("buildRobotsConfig allows /phim18 public titles when allowAdultIndexing is true and blocks private paths and AI bots", () => {
  const cfg = buildRobotsConfig("", "https://vuaphim.vn/sitemap.xml", true);
  assert.equal(cfg.sitemap, "https://vuaphim.vn/sitemap.xml");
  const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules];
  const wildcard = rules.find((r) => r.userAgent === "*");
  assert.ok(wildcard);
  const disallow = Array.isArray(wildcard.disallow) ? wildcard.disallow : [wildcard.disallow];
  assert.ok(!disallow.includes("/phim18"));
  assert.ok(disallow.includes("/phim18/dang-video"));
  assert.ok(disallow.includes("/phim18/tai-khoan"));
  const aiRule = rules.find((r) => Array.isArray(r.userAgent) && r.userAgent.includes("GPTBot"));
  assert.ok(aiRule);
  assert.equal(aiRule.disallow, "/");
});

test("buildRobotsConfig blocks /phim18 when allowAdultIndexing is false", () => {
  const cfg = buildRobotsConfig(
    "User-agent: *\nAllow: /phim18",
    "https://vuaphim.vn/sitemap.xml",
    false,
  );
  const rules = Array.isArray(cfg.rules) ? cfg.rules : [cfg.rules];
  const wildcard = rules.find((r) => r.userAgent === "*");
  assert.ok(wildcard);
  const disallow = Array.isArray(wildcard.disallow) ? wildcard.disallow : [wildcard.disallow];
  assert.ok(disallow.includes("/phim18"));
});

test("splitSeoKeywords deduplicates movie and global keywords case-insensitively", () => {
  const keywords = splitSeoKeywords("Phim Hay, vuaphim, phim hay, Phim 18+", [
    "Lật Mặt 7",
    "vuaphim",
  ]);
  assert.deepEqual(keywords, ["Lật Mặt 7", "vuaphim", "Phim Hay", "Phim 18+"]);
});
