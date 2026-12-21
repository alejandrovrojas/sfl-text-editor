// sfl-text-editor
// 0.1.0
//
// a single-file, dependency-free rich-text editor as a single custom HTML element
// <rich-text-editor> (class RichTextEditor). the structured text format is a plain
// string with two layers of structure on top of it, similar to NSAttributedString
// or the Google Docs model. blocks (paragraph, heading...) are the lines of the
// string, one block per "\n"-separated line. marks (bold, link...) are ranges
// over the whole string. the initial document is given to the element as plain text,
// with the blocks and marks as optional attributes:
//
//     type Attributes = Record<string, unknown>;
//
//     type Block = {
//        type:        string;
//        attributes?: Attributes;
//     };
//
//     type Mark = {
//        type:        string;
//        start:       number;
//        end:         number;
//        attributes?: Attributes;
//     };
//
//     type Doc = {
//        text:   string;
//        blocks: Block[];
//        marks:  Mark[];
//     };
//
//     Doc {
//         "text": "Lorem ipsum\nDolor sit amet, consectetur adipiscing elit,\nsed do eiusmod tempor incididunt...",
//
//         "blocks": [
//             { "type": "heading", "attributes": { "level": 1 } },
//             { "type": "paragraph" },
//             { "type": "paragraph" }
//         ],
//
//         "marks": [
//             { "type": "bold", "start": 6, "end": 11 },
//             { "type": "link", "start": 28, "end": 39, "attributes": { "href": "https://example.com" } }
//         ]
//     }
//
// blocks[i] describes line (paragraph) i of text, so blocks.length is always the number of "\n" + 1,
// mark offsets count UTF-16 code units (JS string indices), end is exclusive. a "\n" starts
// a new block. a soft line break inside a block (shift+enter) is U+2028, rendered as <br/>.
// marks never span a "\n" and are sorted to ensure correct wrapping. marks are also exclusive,
// so typing at the edge of a mark does not extend it (thank god).
//
// the initial document is read from the element content: its trimmed text content is the text,
// the optional blocks and marks attributes hold the JSON arrays from the stored (escaped) format.
// the initial (server-side rendered) state would look something like:
//
//     <rich-text-editor
//         blocks='[
//             { "type": "heading", "attributes": { "level": 1 } },
//             { "type": "paragraph" },
//             { "type": "paragraph" }
//         ]'
//
//         marks='[
//             { "type": "bold", "start": 6, "end": 11 },
//             { "type": "link", "start": 28, "end": 39, "attributes": { "href": "https://example.com" } }
//         ]'>
//
//         Lorem ipsum
//         Dolor sit amet, consectetur adipiscing elit,
//         sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
//     </rich-text-editor>
//
// without the attributes every line becomes a paragraph without any marks, so the text
// content can still be read/indexed/rendered as plain text.
//
//     <rich-text-editor>
//         Lorem ipsum
//         Dolor sit amet, consectetur adipiscing elit,
//         sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
//     </rich-text-editor>
//
// the element is rendered on the client with a toolbar and an editable area that holds one
// element per block. for the document above (with the attributes):
//
//     <rich-text-editor>
//         <editor-toolbar>
//             ...
//         </editor-toolbar>
//
//         <editor-area contenteditable="true">
//             <h1>Lorem <strong>ipsum</strong></h1>
//             <p>Dolor sit amet, <a href="https://example.com">consectetur</a> adipiscing elit,</p>
//             <p>sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>
//         </editor-area>
//     </rich-text-editor>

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

type Selection = {
	anchor: number;
	focus:  number;
};

type Snapshot = {
	doc:       Doc;
	selection: Selection;
};

type LineRange = {
	line_index: number;
	line_start: number;
	line_end:   number;
};

type TextEdit = {
	start:    number;
	end:      number;
	inserted: string;
	marks?:   Mark[];
	blocks?:  Block[];
};

type DOMPosition = {
	node:   Node;
	offset: number;
};

type DOMSelection = {
	anchor_node:   Node;
	anchor_offset: number;
	focus_node:    Node;
	focus_offset:  number;
};

type EditorState = {
	selection: Selection;
	text:      string;
	blocks:    Block[];
	marks:     Mark[];
	html:      string;
};

const NEWLINE                      = '\n';
const SOFT_NEWLINE                 = '\u2028';
const CLIPBOARD_FRAGMENT_MIME_TYPE = 'application/x-sfl-text-editor';
const DEFAULT_BLOCK_TYPE           = 'paragraph';
const BLOCK_INDEX_ATTRIBUTE        = 'data-i';
const SOFT_BREAK_ATTRIBUTE         = 'data-br';
const EDITOR_AREA_TAG_NAME         = 'editor-area';
const EDITOR_TOOLBAR_TAG_NAME      = 'editor-toolbar';
const MARK_WRAP_ORDER              = ['link', 'bold', 'italic'];
const HISTORY_LIMIT                = 200;

const TOOLBAR_BUTTONS = [
	{ action: 'bold',      label: 'B'  },
	{ action: 'italic',    label: 'I'  },
	{ action: 'link',      label: 'A'  },
	{ action: 'paragraph', label: 'P'  },
	{ action: 'code',      label: 'C'  },
	{ action: 'heading_1', label: 'H1' },
	{ action: 'heading_2', label: 'H2' },
];

function util_clamp_number(value: number, minimum: number, maximum: number): number {
	return Math.min(Math.max(value, minimum), maximum);
}

function util_escape_html(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function text_count_newlines(text: string): number {
	let newline_count = 0;

	for (let offset = 0; offset < text.length; offset++) {
		if (text[offset] === NEWLINE) {
			newline_count++;
		}
	}

	return newline_count;
}

function text_normalize_line_endings(text: string): string {
	return text.replace(/\r\n?/g, NEWLINE);
}

function text_get_line_ranges(text: string): LineRange[] {
	const line_ranges: LineRange[] = [];

	let line_start = 0;

	for (let offset = 0; offset <= text.length; offset++) {
		const is_end_of_line = offset === text.length || text[offset] === NEWLINE;

		if (is_end_of_line) {
			line_ranges.push({
				line_index: line_ranges.length,
				line_start: line_start,
				line_end:   offset,
			});

			line_start = offset + 1;
		}
	}

	return line_ranges;
}

function text_find_line_index_at_offset(text: string, offset: number): number {
	const clamped_offset = util_clamp_number(offset, 0, text.length);

	return text_count_newlines(text.slice(0, clamped_offset));
}

function text_clamp_range(text: string, start: number, end: number): [number, number] {
	const first_offset  = util_clamp_number(Math.min(start, end), 0, text.length);
	const second_offset = util_clamp_number(Math.max(start, end), 0, text.length);

	return [first_offset, second_offset];
}

function text_split_range_into_line_segments(text: string, range_start: number, range_end: number): [number, number][] {
	const line_segments: [number, number][] = [];

	for (const { line_start, line_end } of text_get_line_ranges(text)) {
		const segment_start = Math.max(range_start, line_start);
		const segment_end   = Math.min(range_end, line_end);

		if (segment_start < segment_end) {
			line_segments.push([segment_start, segment_end]);
		}
	}

	return line_segments;
}

function text_find_edit_between(old_text: string, new_text: string): TextEdit {
	const shortest_length = Math.min(old_text.length, new_text.length);

	let common_prefix_length = 0;

	while (
		common_prefix_length < shortest_length &&
		old_text[common_prefix_length] === new_text[common_prefix_length]
	) {
		common_prefix_length++;
	}

	let common_suffix_length = 0;

	while (
		common_suffix_length < shortest_length - common_prefix_length &&
		old_text[old_text.length - 1 - common_suffix_length] ===
		new_text[new_text.length - 1 - common_suffix_length]
	) {
		common_suffix_length++;
	}

	return {
		start:    common_prefix_length,
		end:      old_text.length - common_suffix_length,
		inserted: new_text.slice(common_prefix_length, new_text.length - common_suffix_length),
	};
}

function dom_find_block_element_containing_node(root_element: HTMLElement, node: Node): HTMLElement | null {
	let current_node: Node | null = node;

	while (current_node !== null && current_node.parentNode !== root_element) {
		current_node = current_node.parentNode;
	}

	return current_node as HTMLElement | null;
}

function dom_position_to_offset(root_element: HTMLElement, text: string, node: Node, node_offset: number): number {
	const line_ranges = text_get_line_ranges(text);

	if (node === root_element) {
		if (node_offset >= line_ranges.length) {
			return text.length;
		}

		return line_ranges[node_offset].line_start;
	}

	const block_element = dom_find_block_element_containing_node(root_element, node);

	if (block_element === null) {
		return 0;
	}

	// measures the text between the start of the block and the position, which ignores the mark elements in between
	const block_index = Number(block_element.getAttribute(BLOCK_INDEX_ATTRIBUTE));
	const line_range  = line_ranges[block_index];

	const range_from_block_start_to_position = document.createRange();

	range_from_block_start_to_position.setStart(block_element, 0);
	range_from_block_start_to_position.setEnd(node, node_offset);

	// soft breaks are br elements without text, so they are counted separately
	const soft_break_count = range_from_block_start_to_position.cloneContents().querySelectorAll(`br[${SOFT_BREAK_ATTRIBUTE}]`).length;

	const offset_within_line = range_from_block_start_to_position.toString().length + soft_break_count;

	return line_range.line_start + offset_within_line;
}

function dom_find_position_in_block(block_element: Element, offset_within_line: number): DOMPosition | null {
	const line_walker = document.createTreeWalker(block_element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

	let consumed_length = 0;

	while (line_walker.nextNode() !== null) {
		const walked_node = line_walker.currentNode;

		if (walked_node.nodeType === Node.TEXT_NODE) {
			const text_length = (walked_node.textContent ?? '').length;

			if (offset_within_line <= consumed_length + text_length) {
				return {
					node:   walked_node,
					offset: offset_within_line - consumed_length,
				};
			}

			consumed_length += text_length;

			continue;
		}

		if (!(walked_node as Element).hasAttribute(SOFT_BREAK_ATTRIBUTE)) {
			continue;
		}

		consumed_length += 1;

		if (offset_within_line === consumed_length) {
			const parent_node = walked_node.parentNode as Node;

			return {
				node:   parent_node,
				offset: Array.prototype.indexOf.call(parent_node.childNodes, walked_node) + 1,
			};
		}
	}

	return null;
}

function dom_offset_to_position(root_element: HTMLElement, text: string, offset: number): DOMPosition {
	const clamped_offset = util_clamp_number(offset, 0, text.length);
	const line_index     = text_find_line_index_at_offset(text, clamped_offset);
	const line_range     = text_get_line_ranges(text)[line_index];
	const block_element  = root_element.children[line_index];

	const dom_position = dom_find_position_in_block(
		block_element,
		clamped_offset - line_range.line_start,
	);

	if (dom_position === null) {
		return {
			node:   block_element,
			offset: 0,
		};
	}

	return dom_position;
}

function block_create(): Block {
	return {
		type: DEFAULT_BLOCK_TYPE,
	};
}

function mark_create(type: string, start: number, end: number, attributes?: Attributes): Mark {
	if (attributes === undefined) {
		return {
			type:  type,
			start: start,
			end:   end,
		};
	}

	return {
		type:       type,
		start:      start,
		end:        end,
		attributes: { ...attributes },
	};
}

function mark_with_range(mark: Mark, start: number, end: number): Mark {
	if (mark.start === start && mark.end === end) {
		return mark;
	}

	return {
		type:       mark.type,
		start:      start,
		end:        end,
		attributes: mark.attributes,
	};
}

function doc_create(): Doc {
	return {
		text:   '',
		blocks: [block_create()],
		marks:  [],
	};
}

function doc_assert_invariants(doc: Doc): void {
	const expected_block_count = text_count_newlines(doc.text) + 1;

	if (doc.blocks.length !== expected_block_count) {
		throw new Error(`I0 violated: ${doc.blocks.length} blocks for ${expected_block_count} lines`);
	}

	for (const mark of doc.marks) {
		const mark_description = `${mark.type} [${mark.start}, ${mark.end})`;

		const has_integer_offsets = Number.isInteger(mark.start) && Number.isInteger(mark.end);

		if (!has_integer_offsets) {
			throw new Error(`I1 violated: mark ${mark_description} has non-integer offsets`);
		}

		const is_in_bounds_and_non_empty =
			mark.start >= 0 &&
			mark.start < mark.end &&
			mark.end <= doc.text.length;

		if (!is_in_bounds_and_non_empty) {
			throw new Error(`I1 violated: mark ${mark_description} is out of bounds or empty`);
		}

		const marked_text = doc.text.slice(mark.start, mark.end);

		if (marked_text.includes(NEWLINE)) {
			throw new Error(`I1 violated: mark ${mark_description} contains a newline`);
		}
	}
}

function doc_replace_range(doc: Doc, start: number, end: number, inserted: string): Doc {
	// every edit is a replace of [start, end] + `inserted`.
	// deletion first and then insertion, applied to the text, the marks and the blocks
	//     typing/paste   -> start === end, inserted non-empty (pure insertion)
	//     backspace/cut  -> inserted === '' (pure deletion)
	//     overwrite      -> both
	const [first_offset, second_offset] = text_clamp_range(doc.text, start, end);

	const inserted_length     = inserted.length;

	const text_before_range   = doc.text.slice(0, first_offset);
	const text_after_range    = doc.text.slice(second_offset);
	const text_after_deletion = text_before_range + text_after_range;
	const text_after_replace  = text_before_range + inserted + text_after_range;

	// delete [first_offset, second_offset], meaning marks that shrink to nothing are dropped
	const marks_after_deletion: Mark[] = [];

	const offset_after_deletion = (offset: number, deletion_start: number, deletion_end: number): number => {
		if (offset <= deletion_start) {
			return offset;
		}

		if (offset < deletion_end) {
			return deletion_start;
		}

		return offset - (deletion_end - deletion_start);
	}

	for (const mark of doc.marks) {
		const shifted_start = offset_after_deletion(mark.start, first_offset, second_offset);
		const shifted_end   = offset_after_deletion(mark.end, first_offset, second_offset);

		if (shifted_start < shifted_end) {
			marks_after_deletion.push(mark_with_range(mark, shifted_start, shifted_end));
		}
	}

	const marks_after_insertion = marks_after_deletion.map((mark) => {
		// first_offset within mark.start...
		if (mark.start >= first_offset) {
			return mark_with_range(mark, mark.start + inserted_length, mark.end + inserted_length);
		}

		// ...or .end means the insertion is inside a mark and not at the edges
		if (mark.end > first_offset) {
			return mark_with_range(mark, mark.start, mark.end + inserted_length);
		}

		return mark;
	});

	// drops blocks for deleted newlines, then split the line at the insertion point into one
	// piece per inserted segment. a deleted newline removes the block of the line that
	// followed it, so the first line keeps its block
	const deleted_newline_count = text_count_newlines(doc.text.slice(first_offset, second_offset));
	const first_line_index      = text_find_line_index_at_offset(doc.text, first_offset);
	const edited_blocks         = doc.blocks.slice();

	edited_blocks.splice(first_line_index + 1, deleted_newline_count);

	// the line being split by the insertion, expressed in the text after the deletion
	const split_line_index = text_find_line_index_at_offset(text_after_deletion, first_offset);
	const split_line_range = text_get_line_ranges(text_after_deletion)[split_line_index];
	const split_block      = edited_blocks[split_line_index];

	const inserted_segments  = inserted.split(NEWLINE);
	const last_segment_index = inserted_segments.length - 1;

	// each inserted newline splits the line into pieces that all start with the same block type
	const does_piece_have_text = inserted_segments.map((inserted_segment, segment_index) => {
		const has_text_before_insertion =
			segment_index === 0 &&
			first_offset > split_line_range.line_start;

		const has_text_after_insertion =
			segment_index === last_segment_index &&
			first_offset < split_line_range.line_end;

		return inserted_segment.length > 0 || has_text_before_insertion || has_text_after_insertion;
	});

	const split_piece_blocks = inserted_segments.map(() => {
		return split_block;
	});

	// an empty piece becomes a plain paragraph, so pressing enter at the end of a heading starts a paragraph
	for (let piece_index = 0; piece_index < last_segment_index; piece_index++) {
		const is_right_piece_empty = !does_piece_have_text[piece_index + 1];
		const is_left_piece_empty  = !does_piece_have_text[piece_index];

		if (is_right_piece_empty) {
			split_piece_blocks[piece_index + 1] = block_create();
		} else if (is_left_piece_empty) {
			split_piece_blocks[piece_index] = block_create();
		}
	}

	edited_blocks.splice(split_line_index, 1, ...split_piece_blocks);

	return doc_normalize({
		text:   text_after_replace,
		blocks: edited_blocks,
		marks:  marks_after_insertion,
	});
}

function doc_block_set(doc: Doc, block_index: number, block: Block): Doc {
	const is_valid_block_index =
		Number.isInteger(block_index) &&
		block_index >= 0 &&
		block_index < doc.blocks.length;

	if (!is_valid_block_index) {
		throw new RangeError(`block_index ${block_index} is outside 0..${doc.blocks.length - 1}`);
	}

	const blocks = doc.blocks.slice();

	blocks[block_index] = block;

	return {
		text:   doc.text,
		blocks: blocks,
		marks:  doc.marks,
	};
}

function doc_mark_add_range(doc: Doc, type: string, start: number, end: number, attributes?: Attributes): Doc {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const line_segments = text_split_range_into_line_segments(doc.text, range_start, range_end);

	const added_marks = line_segments.map(([segment_start, segment_end]) => {
		return mark_create(type, segment_start, segment_end, attributes);
	});

	return doc_normalize({
		text:   doc.text,
		blocks: doc.blocks,
		marks:  doc.marks.concat(added_marks),
	});
}

function doc_mark_remove_range(doc: Doc, type: string, start: number, end: number): Doc {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const remaining_marks: Mark[] = [];

	for (const mark of doc.marks) {
		const is_affected_by_removal =
			mark.type === type &&
			mark.start < range_end &&
			mark.end > range_start;

		if (!is_affected_by_removal) {
			remaining_marks.push(mark);

			continue;
		}

		if (mark.start < range_start) {
			remaining_marks.push(mark_with_range(mark, mark.start, Math.min(mark.end, range_start)));
		}

		if (mark.end > range_end) {
			remaining_marks.push(mark_with_range(mark, Math.max(mark.start, range_end), mark.end));
		}
	}

	return doc_normalize({
		text:   doc.text,
		blocks: doc.blocks,
		marks:  remaining_marks,
	});
}

function doc_mark_is_range_fully_marked(doc: Doc, type: string, start: number, end: number): boolean {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const line_segments = text_split_range_into_line_segments(doc.text, range_start, range_end);

	if (line_segments.length === 0) {
		return false;
	}

	const marks_of_type = doc.marks.filter((mark) => {
		return mark.type === type;
	});

	return line_segments.every(([segment_start, segment_end]) => {
		let covered_up_to = segment_start;

		for (const mark of marks_of_type) {
			if (mark.start > covered_up_to) {
				return false;
			}

			covered_up_to = Math.max(covered_up_to, mark.end);

			if (covered_up_to >= segment_end) {
				return true;
			}
		}

		return covered_up_to >= segment_end;
	});
}

function doc_mark_toggle_range(doc: Doc, type: string, start: number, end: number, attributes?: Attributes): Doc {
	if (doc_mark_is_range_fully_marked(doc, type, start, end)) {
		return doc_mark_remove_range(doc, type, start, end);
	}

	return doc_mark_add_range(doc, type, start, end, attributes);
}

function doc_normalize(doc: Doc): Doc {
	const compare_marks_canonically = (mark_a: Mark, mark_b: Mark): number => {
		if (mark_a.start !== mark_b.start) {
			return mark_a.start - mark_b.start;
		}

		if (mark_a.end !== mark_b.end) {
			return mark_a.end - mark_b.end;
		}

		if (mark_a.type < mark_b.type) {
			return -1;
		}

		if (mark_a.type > mark_b.type) {
			return 1;
		}

		return 0;
	};

	// 1: clamp to the text and cut marks at newlines, since a mark never spans lines
	const cut_marks: Mark[] = [];

	for (const mark of doc.marks) {
		const clamped_start = util_clamp_number(mark.start, 0, doc.text.length);
		const clamped_end   = util_clamp_number(mark.end, 0, doc.text.length);

		let piece_start = clamped_start;

		for (let offset = clamped_start; offset < clamped_end; offset++) {
			if (doc.text[offset] === NEWLINE) {
				cut_marks.push(mark_with_range(mark, piece_start, offset));

				piece_start = offset + 1;
			}
		}

		cut_marks.push(mark_with_range(mark, piece_start, clamped_end));
	}

	// 2: drop empty marks and sort, so merging only has to look backwards
	const sorted_marks = cut_marks
		.filter((mark) => {
			return mark.start < mark.end;
		})
		.sort(compare_marks_canonically);

	// 3: merge overlapping or touching marks of the same type and attributes
	const merged_marks: Mark[] = [];

	const check_attributes_shallow_equal = (attributes_a?: Attributes, attributes_b?: Attributes): boolean => {
		const record_a = attributes_a ?? {};
		const record_b = attributes_b ?? {};

		const keys_of_a = Object.keys(record_a);
		const keys_of_b = Object.keys(record_b);

		if (keys_of_a.length !== keys_of_b.length) {
			return false;
		}

		return keys_of_a.every((key) => {
			return Object.prototype.hasOwnProperty.call(record_b, key) && record_a[key] === record_b[key];
		});
	}

	for (const mark of sorted_marks) {
		let mergeable_index = -1;

		for (let index = merged_marks.length - 1; index >= 0; index--) {
			const candidate_mark = merged_marks[index];

			const is_mergeable =
				candidate_mark.type === mark.type &&
				candidate_mark.end >= mark.start &&
				check_attributes_shallow_equal(candidate_mark.attributes, mark.attributes);

			if (is_mergeable) {
				mergeable_index = index;

				break;
			}
		}

		if (mergeable_index === -1) {
			merged_marks.push(mark);

			continue;
		}

		const absorbing_mark = merged_marks[mergeable_index];

		merged_marks[mergeable_index] = mark_with_range(
			absorbing_mark,
			absorbing_mark.start,
			Math.max(absorbing_mark.end, mark.end),
		);
	}

	return {
		text:   doc.text,
		blocks: doc.blocks,
		marks:  merged_marks.sort(compare_marks_canonically),
	};
}

function render_text(text: string): string {
	return util_escape_html(text).replaceAll(SOFT_NEWLINE, `<br ${SOFT_BREAK_ATTRIBUTE}>`);
}

function render_mark(mark: Mark, inner_html: string): string {
	switch (mark.type) {
		case 'bold':
			return `<strong>${inner_html}</strong>`;

		case 'italic':
			return `<em>${inner_html}</em>`;

		case 'link':
			return `<a href="${util_escape_html(mark.attributes!.href as string)}">${inner_html}</a>`;

		default:
			return `<span data-type="${util_escape_html(mark.type)}">${inner_html}</span>`;
	}
}

function render_block(block: Block, block_index: number, inner_html: string): string {
	switch (block.type) {
		case 'paragraph':
			return `<p ${BLOCK_INDEX_ATTRIBUTE}="${block_index}">${inner_html}</p>`;

		case 'code':
			return `<code ${BLOCK_INDEX_ATTRIBUTE}="${block_index}">${inner_html}</code>`;

		case 'heading':
			return `<h2 ${BLOCK_INDEX_ATTRIBUTE}="${block_index}">${inner_html}</h2>`;

		case 'subheading':
			return `<h3 ${BLOCK_INDEX_ATTRIBUTE}="${block_index}">${inner_html}</h3>`;

		default:
			return `<div data-type="${util_escape_html(block.type)}" ${BLOCK_INDEX_ATTRIBUTE}="${block_index}">${inner_html}</div>`;
	}
}

function render_doc_to_html(doc: Doc): string {
	let doc_html = '';

	const find_outermost_mark = (marks: Mark[]): Mark => {
		const get_mark_wrap_rank = (mark: Mark): number => {
			const rank = MARK_WRAP_ORDER.indexOf(mark.type);

			if (rank === -1) {
				return MARK_WRAP_ORDER.length;
			}

			return rank;
		}

		return marks.reduce((current_outermost, candidate) => {
			const rank_difference = get_mark_wrap_rank(candidate) - get_mark_wrap_rank(current_outermost);

			if (rank_difference !== 0) {
				return rank_difference < 0 ? candidate : current_outermost;
			}

			if (candidate.start !== current_outermost.start) {
				return candidate.start < current_outermost.start ? candidate : current_outermost;
			}

			return candidate.end > current_outermost.end ? candidate : current_outermost;
		});
	}

	const render_marked_line = (text: string, range_start: number, range_end: number, marks: Mark[]): string => {
		const marks_in_range = marks.filter((mark) => {
			return mark.start < range_end && mark.end > range_start;
		});

		if (marks_in_range.length === 0) {
			return render_text(text.slice(range_start, range_end));
		}

		// the outermost mark claims its whole range first, so a link is one <a> even when bold starts or ends inside it.
		// the text before, inside and after that mark is then rendered with the remaining marks (cut at its edges),
		// which is why this recurses: every level peels off one mark until only plain text is left
		const outermost_mark = find_outermost_mark(marks_in_range);

		const remaining_marks = marks_in_range.filter((mark) => {
			return mark !== outermost_mark;
		});

		const marked_start = Math.max(range_start, outermost_mark.start);
		const marked_end   = Math.min(range_end, outermost_mark.end);

		const html_before_mark = render_marked_line(text, range_start, marked_start, remaining_marks);
		const html_inside_mark = render_marked_line(text, marked_start, marked_end, remaining_marks);
		const html_after_mark  = render_marked_line(text, marked_end, range_end, remaining_marks);

		return html_before_mark + render_mark(outermost_mark, html_inside_mark) + html_after_mark;
	}

	for (const { line_index, line_start, line_end } of text_get_line_ranges(doc.text)) {
		let line_html = '';

		const marks_in_line = doc.marks.filter((mark) => {
			return mark.start >= line_start && mark.end <= line_end;
		});

		// an empty paragraph needs a <br> to keep its height and hold the caret
		if (line_start === line_end) {
			line_html += '<br>';
		}

		// otherwise render marks for this line segment
		line_html += render_marked_line(doc.text, line_start, line_end, marks_in_line);

		// a soft break renders as a <br> (inside the paragraph <p>)
		if (doc.text[line_end - 1] === SOFT_NEWLINE) {
			line_html += '<br>';
		}

		doc_html += render_block(doc.blocks[line_index], line_index, line_html);
	}

	return doc_html;
}

class RichTextEditor extends HTMLElement {
	private current_doc:       Doc          = doc_create();
	private current_selection: Selection = { anchor: 0, focus: 0 };
	private editor_area:       HTMLElement;
	private is_composing:      boolean      = false;
	private history_past:      Snapshot[]   = [];
	private history_future:    Snapshot[]   = [];

	private typing_run_end_offset:                    number | null = null;
	private typing_run_last_character_was_whitespace: boolean       = false;

	constructor() {
		super();

		this.editor_area = document.createElement(EDITOR_AREA_TAG_NAME);

		this.editor_area.contentEditable    = 'true';
		this.editor_area.style.whiteSpace   = 'pre-wrap';
		this.editor_area.style.overflowWrap = 'break-word';
		this.editor_area.style.outline      = 'none';

		this.editor_area.addEventListener('beforeinput',      this.handle_before_input);
		this.editor_area.addEventListener('keydown',          this.handle_key_down);
		this.editor_area.addEventListener('copy',             this.handle_copy);
		this.editor_area.addEventListener('cut',              this.handle_copy);
		this.editor_area.addEventListener('paste',            this.handle_paste);
		this.editor_area.addEventListener('compositionstart', this.handle_composition_start);
		this.editor_area.addEventListener('compositionend',   this.handle_composition_end);
	}

	connectedCallback(): void {
		// in case the DOM element is moved the eventListener is reattached but the inner DOM
		// does not need to be rebuilt
		if (this.editor_area.parentElement === this) {
			document.addEventListener('selectionchange', this.handle_selection_change);
			return;
		}

		const initial_text = (this.textContent ?? '').trim();

		this.replaceChildren();

		const toolbar_element = document.createElement(EDITOR_TOOLBAR_TAG_NAME);

		for (const toolbar_button of TOOLBAR_BUTTONS) {
			const button_element = document.createElement('button');

			button_element.type        = 'button';
			button_element.textContent = toolbar_button.label;

			button_element.setAttribute('data-action', toolbar_button.action);
			button_element.addEventListener('click', this.handle_toolbar_button_click);

			toolbar_element.appendChild(button_element);
		}

		toolbar_element.addEventListener('mousedown', (event) => {
			event.preventDefault();
		});

		this.append(toolbar_element, this.editor_area);

		const blocks_json = this.getAttribute('blocks');
		const marks_json  = this.getAttribute('marks');

		let initial_blocks: Block[] = [];
		let initial_marks:  Mark[]  = [];

		if (blocks_json === null) {
			for (let line_index = 0; line_index <= text_count_newlines(initial_text); line_index++) {
				initial_blocks.push(block_create());
			}
		} else {
			initial_blocks = JSON.parse(blocks_json) as Block[];
		}

		if (marks_json !== null) {
			initial_marks = JSON.parse(marks_json) as Mark[];
		}

		const initial_doc: Doc = {
			text:   initial_text,
			blocks: initial_blocks,
			marks:  initial_marks,
		};

		doc_assert_invariants(initial_doc);

		this.current_doc           = doc_normalize(initial_doc);
		this.editor_area.innerHTML = render_doc_to_html(this.current_doc);

		document.addEventListener('selectionchange', this.handle_selection_change);
	}

	disconnectedCallback(): void {
		document.removeEventListener('selectionchange', this.handle_selection_change);
	}

	get_doc(): Doc {
		return this.current_doc;
	}

	get_state(): EditorState {
		return {
			selection: this.current_selection,
			text:      this.current_doc.text,
			blocks:    this.current_doc.blocks,
			marks:     this.current_doc.marks,
			html:      this.editor_area.innerHTML,
		};
	}

	private read_dom_selection_endpoints(): DOMSelection | null {
		const dom_selection = document.getSelection();

		if (dom_selection === null || dom_selection.rangeCount === 0) {
			return null;
		}

		const is_selection_inside_editor =
			dom_selection.anchorNode !== null &&
			dom_selection.focusNode !== null &&
			this.editor_area.contains(dom_selection.anchorNode) &&
			this.editor_area.contains(dom_selection.focusNode);

		if (!is_selection_inside_editor) {
			return null;
		}

		return {
			anchor_node:   dom_selection.anchorNode as Node,
			anchor_offset: dom_selection.anchorOffset,
			focus_node:    dom_selection.focusNode as Node,
			focus_offset:  dom_selection.focusOffset,
		};
	}

	private read_selection_from_dom(text: string): Selection | null {
		const selection_endpoints = this.read_dom_selection_endpoints();

		if (selection_endpoints === null) {
			return null;
		}

		return {
			anchor: dom_position_to_offset(
				this.editor_area,
				text,
				selection_endpoints.anchor_node,
				selection_endpoints.anchor_offset,
			),
			focus: dom_position_to_offset(
				this.editor_area,
				text,
				selection_endpoints.focus_node,
				selection_endpoints.focus_offset,
			),
		};
	}

	private write_selection_to_dom(): void {
		const is_editor_focused = document.activeElement === this.editor_area;

		if (!is_editor_focused) {
			return;
		}

		const dom_selection = document.getSelection();

		if (dom_selection === null) {
			return;
		}

		const anchor_position = dom_offset_to_position(
			this.editor_area,
			this.current_doc.text,
			this.current_selection.anchor,
		);

		const focus_position = dom_offset_to_position(
			this.editor_area,
			this.current_doc.text,
			this.current_selection.focus,
		);

		dom_selection.setBaseAndExtent(
			anchor_position.node,
			anchor_position.offset,
			focus_position.node,
			focus_position.offset,
		);
	}

	private render_and_restore_selection(): void {
		this.editor_area.innerHTML = render_doc_to_html(this.current_doc);

		this.write_selection_to_dom();
	}

	private record_history_snapshot(): void {
		this.history_past.push({
			doc:       this.current_doc,
			selection: this.current_selection,
		});

		if (this.history_past.length > HISTORY_LIMIT) {
			this.history_past.shift();
		}

		this.history_future = [];
	}

	private undo(): void {
		const snapshot_to_restore = this.history_past.pop();

		if (snapshot_to_restore === undefined) {
			return;
		}

		this.history_future.push({
			doc:       this.current_doc,
			selection: this.current_selection,
		});

		this.typing_run_end_offset = null;

		this.current_doc       = snapshot_to_restore.doc;
		this.current_selection = snapshot_to_restore.selection;

		this.render_and_restore_selection();
	}

	private redo(): void {
		const snapshot_to_restore = this.history_future.pop();

		if (snapshot_to_restore === undefined) {
			return;
		}

		this.history_past.push({
			doc:       this.current_doc,
			selection: this.current_selection,
		});

		this.typing_run_end_offset = null;

		this.current_doc       = snapshot_to_restore.doc;
		this.current_selection = snapshot_to_restore.selection;

		this.render_and_restore_selection();
	}

	private apply_doc_change(changed_doc: Doc): void {
		this.typing_run_end_offset = null;

		this.record_history_snapshot();

		this.current_doc = changed_doc;

		this.render_and_restore_selection();
	}

	private apply_text_edit(text_edit: TextEdit, selection_after_edit?: Selection): void {
		const edited_doc = doc_replace_range(
			this.current_doc,
			text_edit.start,
			text_edit.end,
			text_edit.inserted,
		);

		let edited_doc_with_marks = edited_doc;

		if (text_edit.marks !== undefined) {
			const pasted_marks = text_edit.marks.map((mark) => {
				return mark_with_range(mark, mark.start + text_edit.start, mark.end + text_edit.start);
			});

			edited_doc_with_marks = doc_normalize({
				text:   edited_doc.text,
				blocks: edited_doc.blocks,
				marks:  edited_doc.marks.concat(pasted_marks),
			});
		}

		// pasted blocks: line i of the clipboard becomes line i of the paste. the first pasted line
		// continues the line the caret is in, so its block type is only taken when the paste starts
		// at the beginning of a line. single-line pastes only take it into an empty line, so copying
		// a word out of a heading does not turn the destination into a heading.
		const is_pasted_at_line_start = text_edit.start === 0 || this.current_doc.text[text_edit.start - 1] === NEWLINE;

		const is_pasted_into_empty_line =
			is_pasted_at_line_start &&
			(text_edit.end === this.current_doc.text.length || this.current_doc.text[text_edit.end] === NEWLINE);

		if (text_edit.blocks !== undefined && (text_edit.blocks.length > 1 || is_pasted_into_empty_line)) {
			const first_pasted_line_index = text_find_line_index_at_offset(this.current_doc.text, text_edit.start);

			for (let pasted_block_index = 0; pasted_block_index < text_edit.blocks.length; pasted_block_index++) {
				if (pasted_block_index === 0 && !is_pasted_at_line_start) {
					continue;
				}

				edited_doc_with_marks = doc_block_set(
					edited_doc_with_marks,
					first_pasted_line_index + pasted_block_index,
					text_edit.blocks[pasted_block_index],
				);
			}
		}

		const caret_offset = text_edit.start + text_edit.inserted.length;

		// undo steps are grouped into word steps
		const is_single_character_typing =
			text_edit.start === text_edit.end &&
			text_edit.inserted.length === 1 &&
			text_edit.inserted !== NEWLINE &&
			text_edit.inserted !== SOFT_NEWLINE;

		const is_whitespace_typed = /\s/.test(text_edit.inserted);

		const is_new_word_starting =
			this.typing_run_last_character_was_whitespace &&
			!is_whitespace_typed;

		const continues_typing_run =
			is_single_character_typing &&
			this.typing_run_end_offset === text_edit.start &&
			!is_new_word_starting;

		if (!continues_typing_run) {
			this.record_history_snapshot();
		}

		if (is_single_character_typing) {
			this.typing_run_end_offset = caret_offset;
			this.typing_run_last_character_was_whitespace = is_whitespace_typed;
		} else {
			this.typing_run_end_offset = null;
		}

		this.current_doc       = edited_doc_with_marks;
		this.current_selection = selection_after_edit ?? {
			anchor: caret_offset,
			focus:  caret_offset,
		};

		this.render_and_restore_selection();
	}

	private get_selected_range(): [number, number] {
		return [
			Math.min(this.current_selection.anchor, this.current_selection.focus),
			Math.max(this.current_selection.anchor, this.current_selection.focus),
		];
	}

	private get_selected_range_or_word_at_caret(): [number, number] {
		const [selection_start, selection_end] = this.get_selected_range();

		if (selection_start !== selection_end) {
			return [selection_start, selection_end];
		}

		const text = this.current_doc.text;

		let word_start = selection_start;
		let word_end   = selection_end;

		while (word_start > 0 && !/\s/.test(text[word_start - 1])) {
			word_start--;
		}

		while (word_end < text.length && !/\s/.test(text[word_end])) {
			word_end++;
		}

		return [word_start, word_end];
	}

	private toggle_mark_on_selection(mark_type: string, attributes?: Attributes): void {
		const [selection_start, selection_end] = this.get_selected_range_or_word_at_caret();

		if (selection_start === selection_end) {
			return;
		}

		this.apply_doc_change(
			doc_mark_toggle_range(this.current_doc, mark_type, selection_start, selection_end, attributes),
		);
	}

	private toggle_link_on_selection(): void {
		const [selection_start, selection_end] = this.get_selected_range_or_word_at_caret();

		if (selection_start === selection_end) {
			return;
		}

		const is_already_linked = doc_mark_is_range_fully_marked(
			this.current_doc,
			'link',
			selection_start,
			selection_end,
		);

		if (is_already_linked) {
			this.toggle_mark_on_selection('link');

			return;
		}

		const href = window.prompt('link url');

		if (href === null || href === '') {
			return;
		}

		this.toggle_mark_on_selection('link', { href: href });
	}

	private set_block_type_on_selection(block: Block): void {
		const [selection_start, selection_end] = this.get_selected_range();

		// a triple click includes the trailling \n and it should not include the next line for crying out loud!!!!
		const ends_at_start_of_next_line =
			selection_end > selection_start &&
			this.current_doc.text[selection_end - 1] === NEWLINE;

		const last_selected_offset = ends_at_start_of_next_line ? selection_end - 1 : selection_end;

		const first_line_index = text_find_line_index_at_offset(this.current_doc.text, selection_start);
		const last_line_index  = text_find_line_index_at_offset(this.current_doc.text, last_selected_offset);

		let changed_doc = this.current_doc;

		for (let line_index = first_line_index; line_index <= last_line_index; line_index++) {
			changed_doc = doc_block_set(changed_doc, line_index, block);
		}

		this.apply_doc_change(changed_doc);
	}

	private read_plain_text_from_input_event(event: InputEvent): string {
		if (event.dataTransfer !== null) {
			return text_normalize_line_endings(event.dataTransfer.getData('text/plain'));
		}

		return text_normalize_line_endings(event.data ?? '');
	}

	private read_doc_from_clipboard(clipboard_data: DataTransfer, pasted_text: string): Doc | undefined {
		const copied_doc_json = clipboard_data.getData(CLIPBOARD_FRAGMENT_MIME_TYPE);

		if (copied_doc_json === '') {
			return undefined;
		}

		try {
			const copied_doc = JSON.parse(copied_doc_json) as Doc;

			// @note -- probably too defensive?
			const has_valid_shape =
				Array.isArray(copied_doc.marks) &&
				Array.isArray(copied_doc.blocks) &&
				copied_doc.text === pasted_text &&
				copied_doc.blocks.every((block) => typeof block?.type === 'string') &&
				copied_doc.blocks.length === text_count_newlines(pasted_text) + 1;

			if (!has_valid_shape) {
				return undefined;
			}

			return copied_doc;
		} catch {
			return undefined;
		}
	}

	private read_target_offsets(event: InputEvent): [number, number] {
		const target_ranges = event.getTargetRanges();

		if (target_ranges.length > 0) {
			const target_range = target_ranges[0];

			const start_offset = dom_position_to_offset(
				this.editor_area,
				this.current_doc.text,
				target_range.startContainer,
				target_range.startOffset,
			);

			const end_offset = dom_position_to_offset(
				this.editor_area,
				this.current_doc.text,
				target_range.endContainer,
				target_range.endOffset,
			);

			return [Math.min(start_offset, end_offset), Math.max(start_offset, end_offset)];
		}

		const dom_selection = this.read_selection_from_dom(this.current_doc.text) ?? this.current_selection;

		return [
			Math.min(dom_selection.anchor, dom_selection.focus),
			Math.max(dom_selection.anchor, dom_selection.focus),
		];
	}

	private build_text_edit_from_input_event(event: InputEvent): TextEdit | null {
		const [start_offset, end_offset] = this.read_target_offsets(event);

		switch (event.inputType) {
			case 'insertText':
			case 'insertReplacementText':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: text_normalize_line_endings(event.data ?? ''),
				};

			case 'insertParagraph':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: NEWLINE,
				};

			case 'insertLineBreak':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: SOFT_NEWLINE,
				};

			case 'insertFromPaste':
			case 'insertFromPasteAsQuotation':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: this.read_plain_text_from_input_event(event),
				};

			case 'deleteContentBackward':
				return {
					start:    start_offset === end_offset ? start_offset - 1 : start_offset,
					end:      end_offset,
					inserted: '',
				};

			case 'deleteContentForward':
				return {
					start:    start_offset,
					end:      start_offset === end_offset ? end_offset + 1 : end_offset,
					inserted: '',
				};

			case 'deleteByCut':
			case 'deleteWordBackward':
			case 'deleteWordForward':
			case 'deleteSoftLineBackward':
			case 'deleteSoftLineForward':
			case 'deleteHardLineBackward':
			case 'deleteHardLineForward':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: '',
				};

			default:
				return null;
		}
	}

	private handle_toolbar_button_click = (event: Event): void => {
		const clicked_button = (event.target as HTMLButtonElement);

		switch (clicked_button.getAttribute('data-action')) {
			case 'bold':
				this.toggle_mark_on_selection('bold');
				break;

			case 'italic':
				this.toggle_mark_on_selection('italic');
				break;

			case 'link':
				this.toggle_link_on_selection();
				break;

			case 'paragraph':
				this.set_block_type_on_selection({ type: 'paragraph' });
				break;

			case 'code':
				this.set_block_type_on_selection({ type: 'code' });
				break;

			case 'heading_1':
				this.set_block_type_on_selection({ type: 'heading', attributes: { level: 1 } });
				break;

			case 'heading_2':
				this.set_block_type_on_selection({ type: 'heading', attributes: { level: 2 } });
				break;
		}
	};

	private handle_key_down = (event: KeyboardEvent): void => {
		if (this.is_composing) {
			return;
		}

		if (event.key === 'Enter' && event.shiftKey) {
			event.preventDefault();

			const [selection_start, selection_end] = this.get_selected_range();

			this.apply_text_edit({
				start:    selection_start,
				end:      selection_end,
				inserted: SOFT_NEWLINE,
			});

			return;
		}

		const is_modifier_pressed = event.metaKey || event.ctrlKey;

		if (!is_modifier_pressed || event.altKey) {
			return;
		}

		const pressed_key = event.key.toLowerCase();

		const is_undo_shortcut = pressed_key === 'z' && !event.shiftKey;
		const is_redo_shortcut = pressed_key === 'z' && event.shiftKey;

		if (is_undo_shortcut) {
			event.preventDefault();

			this.undo();
		}

		if (is_redo_shortcut) {
			event.preventDefault();

			this.redo();
		}
	};

	private handle_before_input = (event: InputEvent): void => {
		if (this.is_composing) {
			return;
		}

		event.preventDefault();

		if (event.inputType === 'historyUndo') {
			this.undo();

			return;
		}

		if (event.inputType === 'historyRedo') {
			this.redo();

			return;
		}

		const text_edit = this.build_text_edit_from_input_event(event);

		if (text_edit === null) {
			return;
		}

		const is_nothing_to_change =
			text_edit.start === text_edit.end &&
			text_edit.inserted === '';

		// backspace at the start of the doc or delete at its end produces out-of-range edits
		const is_out_of_bounds =
			text_edit.start < 0 ||
			text_edit.end > this.current_doc.text.length;

		if (is_nothing_to_change || is_out_of_bounds) {
			return;
		}

		this.apply_text_edit(text_edit);
	};

	private handle_copy = (event: ClipboardEvent): void => {
		const dom_selection = this.read_selection_from_dom(this.current_doc.text) ?? this.current_selection;

		const selection_start = Math.min(dom_selection.anchor, dom_selection.focus);
		const selection_end   = Math.max(dom_selection.anchor, dom_selection.focus);

		if (selection_start === selection_end || event.clipboardData === null) {
			return;
		}

		event.preventDefault();

		const copied_text = this.current_doc.text.slice(selection_start, selection_end);

		// marks are clipped to the selection and made relative to its start
		const copied_marks: Mark[] = [];

		for (const mark of this.current_doc.marks) {
			const clipped_start = Math.max(mark.start, selection_start) - selection_start;
			const clipped_end   = Math.min(mark.end, selection_end) - selection_start;

			if (clipped_start < clipped_end) {
				copied_marks.push(mark_with_range(mark, clipped_start, clipped_end));
			}
		}

		// one block per copied line, so a paste can restore the block types
		const first_copied_line_index = text_find_line_index_at_offset(this.current_doc.text, selection_start);

		const copied_doc: Doc = {
			text:   copied_text,
			marks:  copied_marks,
			blocks: this.current_doc.blocks.slice(
				first_copied_line_index,
				first_copied_line_index + text_count_newlines(copied_text) + 1,
			),
		};

		event.clipboardData.setData('text/plain', copied_text);
		event.clipboardData.setData(CLIPBOARD_FRAGMENT_MIME_TYPE, JSON.stringify(copied_doc));

		if (event.type === 'cut') {
			this.apply_text_edit({
				start:    selection_start,
				end:      selection_end,
				inserted: '',
			});
		}
	};

	private handle_paste = (event: ClipboardEvent): void => {
		if (this.is_composing || event.clipboardData === null) {
			return;
		}

		const pasted_text = text_normalize_line_endings(event.clipboardData.getData('text/plain'));
		const copied_doc  = this.read_doc_from_clipboard(event.clipboardData, pasted_text);

		// without a valid doc the paste falls through to a plain-text paste ;~)
		if (copied_doc === undefined) {
			return;
		}

		event.preventDefault();

		const dom_selection = this.read_selection_from_dom(this.current_doc.text) ?? this.current_selection;

		this.apply_text_edit({
			start:    Math.min(dom_selection.anchor, dom_selection.focus),
			end:      Math.max(dom_selection.anchor, dom_selection.focus),
			inserted: pasted_text,
			marks:    copied_doc.marks,
			blocks:   copied_doc.blocks,
		});
	};

	private handle_composition_start = (): void => {
		this.is_composing = true;
	};

	private handle_composition_end = (): void => {
		this.is_composing = false;

		// @note -- a lot of work for finding a single-char change?
		// input is not intercepted while composing, so the finished text is read back from the dom
		const plain_text_from_dom = Array
			.from(this.editor_area.children)
			.map((block_element) => {
				const line_walker = document.createTreeWalker(block_element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

				let line_text = '';

				while (line_walker.nextNode() !== null) {
					const walked_node = line_walker.currentNode;

					if (walked_node.nodeType === Node.TEXT_NODE) {
						line_text += walked_node.textContent ?? '';
					} else if ((walked_node as Element).hasAttribute(SOFT_BREAK_ATTRIBUTE)) {
						line_text += SOFT_NEWLINE;
					}
				}

				return line_text;
			})
			.join(NEWLINE);

		// diffs by common prefix and suffix, enough to turn a finished composition into one edit
		const text_edit        = text_find_edit_between(this.current_doc.text, plain_text_from_dom);
		const selection_in_dom = this.read_selection_from_dom(plain_text_from_dom);

		this.apply_text_edit(text_edit, selection_in_dom ?? undefined);
	};

	private handle_selection_change = (): void => {
		if (this.is_composing) {
			return;
		}

		const selection_in_dom = this.read_selection_from_dom(this.current_doc.text);

		if (selection_in_dom === null) {
			return;
		}

		this.current_selection = selection_in_dom;
	};
}

export {
	Doc,
	Mark,
	Block,
	RichTextEditor,
	doc_replace_range,
	doc_block_set,
	doc_mark_add_range,
	doc_mark_remove_range,
	doc_mark_toggle_range,
	doc_mark_is_range_fully_marked,
	doc_normalize,
	doc_assert_invariants,
	doc_create,
	render_doc_to_html,
}
