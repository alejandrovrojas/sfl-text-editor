sfl-text-editor
0.1.0

a single-file, dependency-free rich-text editor as one custom element,
<rich-text-editor>. the document is plain text first, readable as is, with
block and mark runs on top of it.

    type Style = { type: string, ...attributes };
    type Run   = [length, ...styles];

    type Doc = {
       text:   string;
       blocks: Run[];
       marks:  Run[];
    };

    Doc {
        "text": "Title\n\nSome text\nwrapped.\n\n- Item a\n- Item b",

        "blocks": [
            [7,  { "type": "heading" }],
            [20, { "type": "plain" }],
            [9,  { "type": "item_bullet" }],
            [8,  { "type": "item_bullet" }]
        ],

        "marks": [
            [17],
            [7, { "type": "bold" }],
            [5],
            [4, { "type": "bold" }, { "type": "link", "href": "https://example.com" }],
            [2, { "type": "link", "href": "https://example.com" }],
            [9]
        ]
    }

runs store lengths only, a run's position is the sum of the lengths before it.
blocks and marks both cover the whole text. a block run is prefix + content +
separator: the prefix is the item marker ("- ", "# ", "[ ] ", "[x] ", one tab
per level), the separator is "\n" between items of one type and "\n\n"
otherwise. a "\n" inside content is a soft break. a mark run holds zero or more
styles; a link split by bold is still one link. see spec.txt.

the element reads its text content as the text, and the blocks and marks from
optional JSON attributes:

    <rich-text-editor
        blocks='[[7, { "type": "heading" }], [20, { "type": "plain" }], ...]'
        marks='[[17], [7, { "type": "bold" }], ...]'>
    Title

    Some text
    wrapped.

    - Item a
    - Item b
    </rich-text-editor>

without attributes the text is imported as plain text: blank lines separate
paragraphs, item markers start items, there are no marks.

the client renders a toolbar and an editable area with one element per block,
showing content only:

    <editor-area contenteditable="true">
        <h2 data-i="0">Title</h2>
        <p data-i="1">Some text<br data-br><strong>wrapped</strong>.</p>
        <ul>
            <li data-i="2" style="--level: 0"><a href="https://example.com"><strong>Item</strong> a</a></li>
            <li data-i="3" style="--level: 0">Item b</li>
        </ul>
    </editor-area>
