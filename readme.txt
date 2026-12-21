sfl-text-editor

0.1.0

a single-file, dependency-free rich-text editor as a single custom HTML element
<rich-text-editor> (class RichTextEditor). the structured text format is a plain
string with two layers of structure on top of it, similar to NSAttributedString
or the Google Docs model. blocks (paragraph, heading...) are the lines of the
string, one block per "\n"-separated line. marks (bold, link...) are ranges
over the whole string. the initial document is given to the element as plain text,
with the blocks and marks as optional JSON attributes:

    type Attributes = Record<string, unknown>;

    type Block = {
       type:        string;
       attributes?: Attributes;
    };

    type Mark = {
       type:        string;
       start:       number;
       end:         number;
       attributes?: Attributes;
    };

    type Doc = {
       text:   string;
       blocks: Block[];
       marks:  Mark[];
    };


    Doc {
        "text": "Lorem ipsum\nDolor sit amet, consectetur adipiscing elit,\nsed do eiusmod tempor incididunt...",

        "blocks": [
            { "type": "heading", "attributes": { "level": 1 } },
            { "type": "paragraph" },
            { "type": "paragraph" }
        ],

        "marks": [
            { "type": "bold", "start": 6, "end": 11 },
            { "type": "link", "start": 28, "end": 39, "attributes": { "href": "https://example.com" } }
        ]
    }

blocks[i] describes line (paragraph) i of text, so blocks.length is always the number of "\n" + 1,
mark offsets count UTF-16 code units (JS string indices), end is exclusive. a "\n" starts
a new block. a soft line break inside a block (shift+enter) is U+2028, rendered as <br/>.
marks never span a "\n" and are sorted to ensure correct wrapping. marks are also exclusive,
so typing at the edge of a mark does not extend it (thank god).

the initial document is read from the element content: its trimmed text content is the text,
the optional blocks and marks attributes hold the JSON arrays from the stored (escaped) format.
the initial (server-side rendered) state would look something like:

    <rich-text-editor
        blocks='[
            { "type": "heading", "attributes": { "level": 1 } },
            { "type": "paragraph" },
            { "type": "paragraph" }
        ]'

        marks='[
            { "type": "bold", "start": 6, "end": 11 },
            { "type": "link", "start": 28, "end": 39, "attributes": { "href": "https://example.com" } }
        ]'>

        Lorem ipsum
        Dolor sit amet, consectetur adipiscing elit,
        sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
    </rich-text-editor>

without the attributes every line becomes a paragraph without any marks, so the text
content can still be read/indexed/rendered as plain text.

    <rich-text-editor>
        Lorem ipsum
        Dolor sit amet, consectetur adipiscing elit,
        sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
    </rich-text-editor>

the element is rendered on the client with a toolbar and an editable area that holds one
element per block. for the document above (with the attributes):

    <rich-text-editor>
        <editor-toolbar>
            ...
        </editor-toolbar>

        <editor-area contenteditable="true">
            <h1>Lorem <strong>ipsum</strong></h1>
            <p>Dolor sit amet, <a href="https://example.com">consectetur</a> adipiscing elit,</p>
            <p>sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>
        </editor-area>
    </rich-text-editor>
