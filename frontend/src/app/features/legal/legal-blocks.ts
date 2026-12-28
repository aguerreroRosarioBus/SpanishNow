export type LegalBlock = { kind: 'title' | 'text'; text: string } | { kind: 'list'; items: string[] };

/**
 * Da forma al texto plano de un documento legal: «1. Título» en su propio renglón, viñetas con «- » y párrafos.
 * No cambia ni una palabra y nunca interpreta HTML.
 */
export function legalBlocks(body: string): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  let previousBlank = true;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { previousBlank = true; continue; }
    const last = blocks.at(-1);
    if (line.startsWith('- ')) {
      const item = line.slice(2).trim();
      if (last?.kind === 'list') last.items.push(item); else blocks.push({ kind: 'list', items: [item] });
    } else if (previousBlank && /^\d+\. \S/.test(line) && line.length <= 90 && !/[.:;]$/.test(line)) blocks.push({ kind: 'title', text: line });
    else blocks.push({ kind: 'text', text: line });
    previousBlank = false;
  }
  return blocks;
}
