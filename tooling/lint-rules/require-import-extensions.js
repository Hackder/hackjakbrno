import { defineRule } from "@oxlint/plugins";

import { forEachImportSource } from "./import-sources.js";

const extensionPattern = /\.(js|jsx|mjs|cjs|ts|tsx|mts|cts|json|css)$/;

// The server runs on Node's built-in type stripping, which resolves imports
// like plain ESM: a relative specifier must name the exact file. The client
// follows the same rule so code reads the same on both sides.
export default defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require the file extension on relative import specifiers (e.g. './utils.ts').",
    },
    messages: {
      missingExtension:
        "Import '{{source}}' with its file extension (e.g. '{{source}}.ts'); Node resolves relative imports literally.",
    },
  },
  create(context) {
    return forEachImportSource((node, source) => {
      const isRelative = source.startsWith("./") || source.startsWith("../");
      if (isRelative && !extensionPattern.test(source)) {
        context.report({
          node,
          messageId: "missingExtension",
          data: { source },
        });
      }
    });
  },
});
