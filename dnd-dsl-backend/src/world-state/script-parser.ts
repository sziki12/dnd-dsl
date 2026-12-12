import { URI } from 'langium';
import { NodeFileSystem } from 'langium/node';
import { type CodeBlock, createDndDslServices, Model } from '@dnd-language/index.js';
import { registerBuiltinDocument } from '@dnd-language/builtin-documents.js';

/** One parse/link problem in a script, with a line number relative to the DM's text. */
export type ScriptParseError = { message: string; line: number };

/**
 * Parses a script and links it against the loaded world's source.
 * The script is its own document headed by `reference world "<name>"`.
 * Diagnostics are returned, not thrown, with line numbers relative to the source text.
 * A script without a header is likely called from an event; the header is added for it.
 */
/** The root of a parsed script and how many lines were added before the DM's text (the header). */
const scriptLineOffsets = new WeakMap<object, number>();

/** The line a script node is on in the DM's text (1-based), or undefined when the root is not a script. */
export function scriptLine(root: object, documentLine: number): number | undefined {
  const offset = scriptLineOffsets.get(root);
  return offset === undefined ? undefined : documentLine - offset;
}

export async function parseScript(
  worldName: string,
  worldSource: string,
  source: string,
): Promise<{ codeBlock?: CodeBlock; errors: ScriptParseError[] }> {
  const hasHeader = /^\s*reference\s+world\b/.test(source);
  const scriptSource = hasHeader ? source : `reference world "${worldName}"\n${source}`;
  const addedLines = hasHeader ? 0 : 1;

  const { shared } = createDndDslServices(NodeFileSystem);
  const ws = shared.workspace;
  const worldUri = URI.parse('memory://script/world.dnd');
  const scriptUri = URI.parse('memory://script/run.dnd');
  const worldDoc = ws.LangiumDocumentFactory.fromString(worldSource, worldUri);
  const scriptDoc = ws.LangiumDocumentFactory.fromString(scriptSource, scriptUri);
  ws.LangiumDocuments.addDocument(worldDoc);
  ws.LangiumDocuments.addDocument(scriptDoc);
  // Load pre declared objects
  await registerBuiltinDocument(shared);
  await ws.DocumentBuilder.build([worldDoc, scriptDoc], { validation: true });

  const errors: ScriptParseError[] = [];
  for (const e of scriptDoc.parseResult.parserErrors) {
    const line = (e.token?.startLine ?? 1) - 1;
    errors.push({ message: e.message, line: Math.max(0, line - addedLines) });
  }
  for (const d of scriptDoc.diagnostics ?? []) {
    if (d.severity !== 1) continue;
    errors.push({ message: d.message, line: Math.max(0, d.range.start.line - addedLines) });
  }

  scriptLineOffsets.set(scriptDoc.parseResult.value, addedLines);
  const scriptWorld = (scriptDoc.parseResult.value as Model).World;
  if (scriptWorld && !scriptWorld.isReference) {
    errors.push({ message: 'A script must start with `reference world "<name>"`.', line: 0 });
  } else if (scriptWorld?.isReference && scriptWorld.name !== worldName) {
    errors.push({ message: `Script targets world "${scriptWorld.name}" but "${worldName}" is loaded.`, line: 0 });
  }

  await ws.LangiumDocuments.deleteDocument(worldUri);
  await ws.LangiumDocuments.deleteDocument(scriptUri);

  return { codeBlock: errors.length ? undefined : scriptWorld?.script, errors };
}
