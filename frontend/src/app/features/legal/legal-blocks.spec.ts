import { legalBlocks } from './legal-blocks';

describe('legalBlocks (LEGAL-01: forma del texto legal)', () => {
  it('separa títulos, viñetas y párrafos sin perder palabras ni interpretar HTML', () => {
    const body = 'Intro <b>plana</b>.\n\n1. Primer título\nUn párrafo.\n- uno\n- dos\nCierre.\n\n2. Esto es una frase numerada.\n';
    const blocks = legalBlocks(body);
    expect(blocks).toEqual([
      { kind: 'text', text: 'Intro <b>plana</b>.' },
      { kind: 'title', text: '1. Primer título' },
      { kind: 'text', text: 'Un párrafo.' },
      { kind: 'list', items: ['uno', 'dos'] },
      { kind: 'text', text: 'Cierre.' },
      { kind: 'text', text: '2. Esto es una frase numerada.' }
    ]);
    expect(legalBlocks('')).toEqual([]);
  });
});
