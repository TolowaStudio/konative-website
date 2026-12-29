import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { FORM_DOCUMENT_TYPES } from "@/sanity/formDocumentTypes";

// Form records have private ids: a tokenless client reads none of them and
// reports no error. So any file that names a form type, and builds its own
// Sanity client, must give that client a token. The shared read and write
// clients are checked too, since any reader may use them.
const root = path.resolve(__dirname, "../../../..");
const SHARED_CLIENTS = ["src/sanity/readClient.ts", "src/sanity/writeClient.ts"];
const namesFormType = new RegExp(`\\b(${FORM_DOCUMENT_TYPES.join("|")}|FORM_DOCUMENT_TYPES)\\b`);

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sourceFiles(file);
    return /\.(ts|tsx|js|mjs)$/.test(entry.name) ? [file] : [];
  });
}

/** Sanity `createClient` calls in a file, and whether each one passes a token. */
function clientsIn(file: string, text: string): { file: string; hasToken: boolean }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const factories = new Set<string>();
  const found: { file: string; hasToken: boolean }[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      ["@sanity/client", "next-sanity"].includes(node.moduleSpecifier.text) &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      for (const { name, propertyName } of node.importClause.namedBindings.elements) {
        if ((propertyName ?? name).text === "createClient") factories.add(name.text);
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && factories.has(node.expression.text)) {
      const [config] = node.arguments;
      const hasToken =
        !!config &&
        ts.isObjectLiteralExpression(config) &&
        config.properties.some((p) => p.name?.getText(source) === "token");
      found.push({ file, hasToken });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("readers of form documents", () => {
  const clients = [...sourceFiles("src"), ...sourceFiles("scripts")].flatMap((file) => {
    const text = readFileSync(path.join(root, file), "utf8");
    return SHARED_CLIENTS.includes(file) || namesFormType.test(text) ? clientsIn(file, text) : [];
  });

  it("finds the known clients", () => {
    expect(clients.map((c) => c.file)).toEqual(
      expect.arrayContaining([...SHARED_CLIENTS, "src/app/(frontend)/api/v1/health/route.ts"]),
    );
  });

  it("never reads them with a tokenless client", () => {
    expect(clients.filter((c) => !c.hasToken).map((c) => c.file)).toEqual([]);
  });
});
