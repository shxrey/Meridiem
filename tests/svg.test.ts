import { describe, expect, it } from 'vitest';
import { isActiveSvg } from '../src/core/svg';

const svg = (inside: string, attributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inside}</svg>`;

describe('isActiveSvg', () => {
  it('lets drawings through, also with what the usual programs add', () => {
    const plain = [
      svg('<rect width="9" height="9"/><text>One = 1, and turn it on</text>'),
      svg('<style>@font-face { src: url(data:font/woff2;base64,d09GMg==) }</style><a href="https://example.com">x</a>'),
      svg('<image href="data:image/png;base64,iVBORw0KGgo="/><desc>A description &#38; more</desc>'),
      svg('<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">Text</div></foreignObject>'),
      svg('<metadata><rdf:li>scripted by hand</rdf:li></metadata>', 'inkscape:version="1.3"'),
      `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
        <!ENTITY ns_svg "http://www.w3.org/2000/svg">
        <!ENTITY ns_ai 'http://ns.adobe.com/AdobeIllustrator/10.0/'>
      ]>${svg('')}`,
    ];
    for (const text of plain) expect(isActiveSvg(text), text).toBe(false);
  });

  it('lets words through that only look like a script', () => {
    const plain = [
      svg('<text>Users online = 10</text>'),
      svg('<text aria-label="Users online = 10" data-a=\' once="1"\'>Don\'t</text>'),
      svg('<!-- "online = 10 --><style><![CDATA[ .a { } /* onload = \' */ ]]></style>'),
      `<!DOCTYPE svg [<!ENTITY ns "http://www.w3.org/2000/svg">]>${svg('<title>Turn onwards = left</title>')}`,
    ];
    for (const text of plain) expect(isActiveSvg(text), text).toBe(false);
  });

  it('is not misled by quotes and brackets around one', () => {
    const active = [
      svg('<!-- \' --><g onclick="a()"/><!-- \' -->'),
      svg('<text>"</text><g onclick="a()"/><text>"</text>'),
      svg('<![CDATA[ <g a=" ]]><g onclick="a()"/>'),
      svg('<g a="&#34; >" onclick="a()"/>'),
      svg('<g a=\'"\' onclick="a()" b=\'"\'/>'),
      // These can't be read for sure, so what looks like one counts.
      `<!DOCTYPE svg [<!-- ' -->]>${svg('<g a="\' >" onclick="a()"/>')}`,
      svg('<g a="<" onclick="a()"/>'),
      svg('<g a=">" onclick="a()'),
    ];
    for (const text of active) expect(isActiveSvg(text), text).toBe(true);
  });

  it('finds scripts, however they are written', () => {
    const active = [
      svg('<script>alert(1)</script>'),
      svg('<SCRIPT href="x.js"/>'),
      svg('<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>'),
      svg('', 'onload="alert(1)"'),
      svg('', "\n\tonload\n=\n'alert(1)'"),
      svg('<g a=">" onclick="alert(1)"/>'),
      svg('<foreignObject><iframe src="x"/></foreignObject>'),
      svg('<a href="javascript:alert(1)">x</a>'),
      svg('<a href=" java\nscript:alert(1)">x</a>'),
      svg('<a href="&#106;ava&#x73;cript&#58;alert(1)">x</a>'),
      svg('<a href="java&#9;script:alert(1)">x</a>'),
      svg('<a href="data:text/html,x">x</a>'),
      `<?xml-stylesheet href="x.xsl"?>${svg('')}`,
      `<!DOCTYPE svg [<!ENTITY x "&#60;script>alert(1)&#60;/script>">]>${svg('&x;')}`,
      `<!DOCTYPE svg [<!ENTITY x "&#38;#106;avascript:">]>${svg('<a href="&x;alert(1)">x</a>')}`,
      `<!DOCTYPE svg [<!ENTITY x SYSTEM "https://example.com/x">]>${svg('&x;')}`,
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "x">${svg('<a href="javascript&colon;alert(1)">x</a>')}`,
      svg('\u001b$B%9\u001b(B'),
    ];
    for (const text of active) expect(isActiveSvg(text), text).toBe(true);
  });

  it('is not put off by a character that does not exist', () => {
    expect(isActiveSvg(svg('&#x110000;&#99999999999;'))).toBe(false);
    expect(isActiveSvg(svg('<a href="java&#1114112;script:alert(1)">x</a>'))).toBe(true);
  });

  it('keeps up with a large drawing', () => {
    const start = performance.now();
    expect(isActiveSvg(svg('<path d="M0 0L1 1"/> on on on <<<<'.repeat(100_000)))).toBe(false);
    expect(isActiveSvg(svg('<path d="M0 0L1 1"/> online = 1 <!-- " -->'.repeat(30_000)))).toBe(
      false,
    );
    // These can't be read for sure, which has to show at once as well.
    for (const open of ['<!--a>', '<![CDATA[>', '<?a>', '<a b="', '<']) {
      expect(isActiveSvg(svg(`${open.repeat(100_000)} online = 1`)), open).toBe(true);
    }
    expect(performance.now() - start).toBeLessThan(4000);
  });
});
