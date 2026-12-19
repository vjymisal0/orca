// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { openEditorSurface as surface } from '../document/rich-markdown-editor-host.test-support'
import { currentMarkdown } from '../editing/editor-content'

describe('rich-markdown block round-trip boundaries', () => {
  it('keeps paragraph lines starting with fences or block markers as paragraph text on reopen', () => {
    const typed = surface('')
    for (const [html, expected] of [
      ['<p>``` a</p>\n<p>after</p>', '&#96;&#96;&#96; a\n\nafter'],
      ['<p>foo<br>```js<br>bar</p>', 'foo\n&#96;&#96;&#96;js\nbar'],
      ['<p>foo<br>   ```js</p>', 'foo\n   &#96;&#96;&#96;js'],
      ['<p>```a<br>```b</p>', '&#96;&#96;&#96;a\n&#96;&#96;&#96;b'],
      ['<blockquote><p>``` a</p></blockquote>', '> &#96;&#96;&#96; a'],
      ['<ul><li><p>``` a</p></li></ul>\n<p>after</p>', '- &#96;&#96;&#96; a\n\nafter'],
      ['<p># Title</p>', '&#35; Title'],
      ['<p>- item</p>', '&#45; item'],
      ['<p>1. item</p>', '&#49;. item'],
      ['<p>&gt; quote</p>', '&#62; quote'],
      ['<p>---</p>', '&#45;--'],
      ['<p>**a<br>***</p>', '**a\n&#42;&#42;&#42;'],
      ['<p>__a<br>___</p>', '__a\n&#95;&#95;&#95;'],
      ['<p>a | b<br>--- | ---</p>', 'a | b\n&#45;-- | ---'],
      ['<p># a | b<br>--- | ---</p>', '&#35; a | b\n&#45;-- | ---'],
      ['<p>intro<br>- item</p>', 'intro\n&#45; item'],
      ['<p>intro `<br>- item `</p>', 'intro &#96;\n&#45; item &#96;'],
      ['<p>intro `<br>```js<br>bar `</p>', 'intro &#96;\n&#96;&#96;&#96;js\nbar &#96;'],
      [
        '<p>see `a<br># b` and `c<br>- d` end</p>',
        'see &#96;a\n&#35; b&#96; and &#96;c\n&#45; d&#96; end'
      ],
      [
        '<p><img data-workspace-path="i.png" alt="it\'s `"><br>~~~ run <code>ls</code></p>',
        "![it's `](i.png)\n~~&#126; run `ls`"
      ],
      [
        '<p><img data-workspace-path="i.png" alt="it\'s `"> run `a<br>- b` end</p>',
        "![it's `](i.png) run &#96;a\n&#45; b&#96; end"
      ],
      [
        '<p>a `b<br># c<br>```js` d</p>\n<p>after</p>',
        'a &#96;b\n&#35; c\n&#96;&#96;&#96;js&#96; d\n\nafter'
      ],
      ['<p>a `<br># h<br>``b`c``</p>', 'a &#96;\n&#35; h\n&#96;&#96;b&#96;c&#96;&#96;'],
      ['<p>a ``<br># h<br>`b``c`</p>', 'a &#96;&#96;\n&#35; h\n&#96;b&#96;&#96;c&#96;'],
      [
        '<p><em>see <a href="https://x.com" data-bare-url="https://x.com">https://x.com</a></em>`a<br># b`</p>',
        '*see https://x.com*&#96;a\n&#35; b&#96;'
      ],
      [
        '<p><em>see <a href="https://x.com/a`b" data-bare-url="https://x.com/a`b">https://x.com/a`b</a></em>`c<br># d`</p>',
        '*see https://x.com/a`b*&#96;c\n&#35; d&#96;'
      ],
      [
        '<p><strong>a <a href="https://x.com/a*b![x" data-bare-url="https://x.com/a*b![x">https://x.com/a*b![x</a></strong>`c<br># h<br>`](u)</p>',
        '**a https://x.com/a*b![x**&#96;c\n&#35; h\n&#96;](u)'
      ],
      ['<p><a href="u">a `b ] c<br># d` e</a></p>', '[a &#96;b &#93; c\n&#35; d&#96; e](u)'],
      [
        '<p>[a ``b `c<br># h<br>`` d](https://example.com/`e)</p>',
        '[a &#96;&#96;b &#96;c\n&#35; h\n&#96;&#96; d](https://example.com/&#96;e)'
      ],
      [
        '<p>[a ``b `c<br># h<br>`` d](https://example.com) `e</p>',
        '[a &#96;&#96;b &#96;c\n&#35; h\n&#96;&#96; d](https://example.com) &#96;e'
      ]
    ] as const) {
      typed.editor.innerHTML = html
      const saved = currentMarkdown(typed.scope)
      expect(saved, html).toBe(expected)
      const reopened = surface(saved)
      if (!html.startsWith('<p>[')) {
        expect(reopened.html, html).toBe(html)
        expect(currentMarkdown(reopened.scope), html).toBe(saved)
      } else {
        expect(reopened.editor.querySelector('code'), html).toBeNull()
        expect(reopened.editor.textContent, html).not.toContain('&#')
      }
    }

    // Encoding outer backticks inside a single-text-node link label must also protect inner backticks.
    for (const [html, expected] of [
      [
        '<p><a href="https://example.com/`e">a ``b `c\n# h\n`` d</a></p>',
        '[a &#96;&#96;b &#96;c\n&#35; h\n&#96;&#96; d](https://example.com/&#96;e)'
      ],
      [
        '<p><a href="https://example.com">a ``b `c\n# h\n`` d</a> `e</p>',
        '[a &#96;&#96;b &#96;c\n&#35; h\n&#96;&#96; d](https://example.com) &#96;e'
      ],
      [
        '<p><em data-emphasis-delimiter="_">a <a href="https://x.com/foo_bar![x" data-bare-url="https://x.com/foo_bar![x">https://x.com/foo_bar![x</a></em>`c<br># h<br>`](u)</p>',
        '_a https://x.com/foo_bar![x_&#96;c\n&#35; h\n&#96;](u)'
      ],
      [
        '<ul><li><p>a</p><p><em>!https://x.com/a</em>*`c<br data-wrap-indent="0">```js<br data-wrap-indent="0">`</p></li></ul>',
        '- a<br />*!https://x.com/a**&#96;c\n  &#96;&#96;&#96;js\n  &#96;'
      ]
    ] as const) {
      typed.editor.innerHTML = html
      const saved = currentMarkdown(typed.scope)
      expect(saved, html).toBe(expected)
      const reopened = surface(saved)
      expect(reopened.editor.querySelector('code'), html).toBeNull()
      expect(reopened.editor.querySelector('a')?.getAttribute('href'), html).toContain('https://')
      const resaved = currentMarkdown(reopened.scope)
      expect(surface(resaved).html, html).toBe(reopened.html)
      expect(currentMarkdown(surface(resaved).scope), html).toBe(resaved)
    }

    // Bare CR splits lines in the reader too; inline code with triple backticks or U+2028 stays intact.
    typed.editor.innerHTML = '<p>a&#13;```js</p>'
    const crSaved = currentMarkdown(typed.scope)
    expect(crSaved).toBe('a\r&#96;&#96;&#96;js')
    expect(surface(crSaved).editor.querySelector('pre')).toBeNull()

    typed.editor.innerHTML = '<p><code>a&#13;```b</code></p>'
    const crCodeSaved = currentMarkdown(typed.scope)
    expect(crCodeSaved).toBe('````a ```b````')
    expect(surface(crCodeSaved).editor.querySelector('code')?.textContent).toBe('a ```b')

    typed.editor.innerHTML = '<p><code>a``b</code></p>'
    expect(currentMarkdown(typed.scope)).toBe('```a``b```')
    typed.editor.innerHTML = '<p><code>a\u2028```b</code></p>'
    const u2028Saved = currentMarkdown(typed.scope)
    expect(u2028Saved).toBe('````a\u2028```b````')
    expect(surface(u2028Saved).editor.querySelector('code')?.textContent).toBe('a\u2028```b')

    // Task checkboxes never open a backtick fence, and U+2028 inside heading/list lines still parses as its block.
    for (const byteIdentical of [
      '- [ ] ```js',
      '> - [ ] ```js',
      '# Title\u2028more',
      '1. step\u2028detail',
      '- item\u2028cont'
    ]) {
      expect(currentMarkdown(surface(byteIdentical).scope), byteIdentical).toBe(byteIdentical)
    }
    expect(
      surface('> - [ ] ```js').editor.querySelector('blockquote input[type="checkbox"]')
    ).not.toBeNull()
    expect(surface('-\u00a0item').editor.querySelector('ul li')?.textContent).toBe('item')
    expect(surface('#\u00a0Title').editor.querySelector('h1')?.textContent).toBe('Title')
  })
})
