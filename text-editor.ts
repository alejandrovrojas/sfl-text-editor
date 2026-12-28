// sfl-text-editor
// 0.1.0
//
// a single-file, dependency-free rich-text editor as one custom element,
// <rich-text-editor>. the document is plain text first, readable as is, with
// block and mark runs on top of it.
//
//     type Style = { type: string, ...attributes };
//     type Run   = [length, ...styles];
//
//     type Doc = {
//        text:   string;
//        blocks: Run[];
//        marks:  Run[];
//     };
//
//     Doc {
//         "text": "Title\n\nSome text\nwrapped.\n\n- Item a\n- Item b",
//
//         "blocks": [
//             [7,  { "type": "heading" }],
//             [20, { "type": "plain" }],
//             [9,  { "type": "item_bullet" }],
//             [8,  { "type": "item_bullet" }]
//         ],
//
//         "marks": [
//             [17],
//             [7, { "type": "bold" }],
//             [5],
//             [4, { "type": "bold" }, { "type": "link", "href": "https://example.com" }],
//             [2, { "type": "link", "href": "https://example.com" }],
//             [9]
//         ]
//     }
//
// runs store lengths only, a run's position is the sum of the lengths before it.
// blocks and marks both cover the whole text. a block run is prefix + content +
// separator: the prefix is the item marker ("- ", "# ", "[ ] ", "[x] ", one tab
// per level), the separator is "\n" between items of one type and "\n\n"
// otherwise. a "\n" inside content is a soft break. a mark run holds zero or more
// styles; a link split by bold is still one link. see spec.txt.
//
// the element reads its text content as the text, and the blocks and marks from
// optional JSON attributes:
//
//     <rich-text-editor
//         blocks='[[7, { "type": "heading" }], [20, { "type": "plain" }], ...]'
//         marks='[[17], [7, { "type": "bold" }], ...]'>
//     Title
//
//     Some text
//     wrapped.
//
//     - Item a
//     - Item b
//     </rich-text-editor>
//
// without attributes the text is imported as plain text: blank lines separate
// paragraphs, item markers start items, there are no marks.
//
// the client renders a toolbar and an editable area with one element per block,
// showing content only:
//
//     <editor-area contenteditable="true">
//         <h2 data-i="0">Title</h2>
//         <p data-i="1">Some text<br data-br><strong>wrapped</strong>.</p>
//         <ul>
//             <li data-i="2" style="--level: 0"><a href="https://example.com"><strong>Item</strong> a</a></li>
//             <li data-i="3" style="--level: 0">Item b</li>
//         </ul>
//     </editor-area>

type Style = {
	type: string;
	[attribute: string]: unknown;
};

type Run = [
	number,
	...Style[]
];

type Doc = {
	text:   string;
	blocks: Run[];
	marks:  Run[];
};

type Selection = {
	anchor: number;
	focus:  number;
};

type Snapshot = {
	doc:       Doc;
	selection: Selection;
};

type BlockPart = {
	index:         number;
	style:         Style;
	start:         number;
	content_start: number;
	content_end:   number;
	end:           number;
};

type BlockLayout = {
	prefix:    number;
	separator: number;
};

type BlockSegment = {
	style:   Style;
	content: string;
	marks:   Run[];
};

type BlockRenderContext = {
	index:         number;
	previous_type: string;
	next_type:     string;
	item_number:   number;
};

type MarkSpan = {
	style: Style;
	start: number;
	end:   number;
};

type TextEdit = {
	start:    number;
	end:      number;
	inserted: string;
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
	blocks:    Run[];
	marks:     Run[];
	html:      string;
};

const MARKER_LIST_ITEM         = '- ';
const MARKER_NUMBER_ITEM       = '# ';
const MARKER_TODO_ITEM         = '[ ] ';
const MARKER_TODO_ITEM_CHECKED = '[x] ';

const ATTRIBUTE_BLOCK_INDEX    = 'data-i';
const ATTRIBUTE_SOFT_BREAK     = 'data-br';

const TAG_NAME_EDITOR_AREA     = 'editor-area';
const TAG_NAME_EDITOR_TOOLBAR  = 'editor-toolbar';

const CLIPBOARD_MIME_TYPE      = 'application/x-sfl-text-editor';
const MARK_WRAP_ORDER          = ['link', 'bold', 'italic'];
const HISTORY_LIMIT            = 200;

const DEFAULT_STYLES = `
	@layer sfl-text-editor {
		${TAG_NAME_EDITOR_AREA} {
			display:       block;
			white-space:   pre-wrap;
			overflow-wrap: break-word;
			outline:       none;

			a {
				color: inherit;
			}

			li {
				margin-inline-start: calc(var(--level, 0) * 1.5em);

				&[data-type="todo"] {
					list-style-type: "☐ ";

					&[data-checked="true"] {
						list-style-type: "☑ ";
					}
				}
			}
		}
	}
`;

const TOOLBAR_BUTTONS = [
	{ action: 'toggle_bold',        label: 'B'  },
	{ action: 'toggle_italic',      label: 'I'  },
	{ action: 'toggle_link',        label: 'A'  },
	{ action: 'set_plain',          label: 'P'  },
	{ action: 'set_code',           label: 'C'  },
	{ action: 'set_heading',        label: 'H1' },
	{ action: 'set_subheading',     label: 'H2' },
	{ action: 'toggle_item_bullet', label: '•'  },
	{ action: 'toggle_item_number', label: '1.' },
	{ action: 'toggle_item_todo',   label: '☐'  },
	{ action: 'toggle_todo_done',   label: '⦿'  },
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

function text_normalize_line_endings(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}

function text_clamp_range(text: string, start: number, end: number): [number, number] {
	const first_offset  = util_clamp_number(Math.min(start, end), 0, text.length);
	const second_offset = util_clamp_number(Math.max(start, end), 0, text.length);

	return [first_offset, second_offset];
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

function style_equal(style_a: Style, style_b: Style): boolean {
	const keys_of_a = Object.keys(style_a);
	const keys_of_b = Object.keys(style_b);

	if (keys_of_a.length !== keys_of_b.length) {
		return false;
	}

	return keys_of_a.every((key) => {
		return Object.prototype.hasOwnProperty.call(style_b, key) && style_a[key] === style_b[key];
	});
}

function styles_equal(styles_a: Style[], styles_b: Style[]): boolean {
	if (styles_a.length !== styles_b.length) {
		return false;
	}

	return styles_a.every((style, index) => {
		return style_equal(style, styles_b[index]);
	});
}

function run_create(length: number, styles: Style[]): Run {
	return [length, ...styles];
}

function run_styles(run: Run): Style[] {
	return run.slice(1) as Style[];
}

function runs_total_length(runs: Run[]): number {
	return runs.reduce((total_length, run) => {
		return total_length + run[0];
	}, 0);
}

function runs_split_at(runs: Run[], offset: number): Run[] {
	const split_runs: Run[] = [];

	let run_start = 0;

	for (const run of runs) {
		const run_end = run_start + run[0];

		if (run_start < offset && offset < run_end) {
			split_runs.push(run_create(offset - run_start, run_styles(run)));
			split_runs.push(run_create(run_end - offset, run_styles(run)));
		} else {
			split_runs.push(run);
		}

		run_start = run_end;
	}

	return split_runs;
}

function runs_replace_range(runs: Run[], start: number, end: number, replacement: Run[]): Run[] {
	const runs_before: Run[] = [];
	const runs_after:  Run[] = [];

	let run_start = 0;

	for (const run of runs_split_at(runs_split_at(runs, start), end)) {
		const run_end = run_start + run[0];

		if (run_end <= start) {
			runs_before.push(run);
		} else if (run_start >= end) {
			runs_after.push(run);
		}

		run_start = run_end;
	}

	return runs_before.concat(replacement, runs_after);
}

function runs_slice(runs: Run[], start: number, end: number): Run[] {
	const sliced_runs: Run[] = [];

	let run_start = 0;

	for (const run of runs_split_at(runs_split_at(runs, start), end)) {
		const run_end = run_start + run[0];

		if (run_start >= start && run_end <= end && run[0] > 0) {
			sliced_runs.push(run);
		}

		run_start = run_end;
	}

	return sliced_runs;
}

function runs_map_range(runs: Run[], start: number, end: number, map_styles: (styles: Style[]) => Style[]): Run[] {
	if (start >= end) {
		return runs;
	}

	let run_start = 0;

	return runs_split_at(runs_split_at(runs, start), end).map((run) => {
		const run_end = run_start + run[0];

		const is_inside_range = run_start >= start && run_end <= end;

		run_start = run_end;

		if (!is_inside_range) {
			return run;
		}

		return run_create(run[0], map_styles(run_styles(run)));
	});
}

function runs_merge(runs: Run[]): Run[] {
	const merged_runs: Run[] = [];

	for (const run of runs) {
		if (run[0] === 0) {
			continue;
		}

		const previous_run = merged_runs[merged_runs.length - 1];

		if (previous_run !== undefined && styles_equal(run_styles(previous_run), run_styles(run))) {
			merged_runs[merged_runs.length - 1] = run_create(previous_run[0] + run[0], run_styles(previous_run));

			continue;
		}

		merged_runs.push(run);
	}

	return merged_runs;
}

function marks_splice(marks: Run[], start: number, end: number, inserted_length: number): Run[] {
	// delete [start, end): runs shrink by their overlap and emptied runs are dropped
	const marks_after_deletion: Run[] = [];

	let run_start = 0;

	for (const run of marks) {
		const run_end       = run_start + run[0];
		const deleted_count = Math.max(0, Math.min(run_end, end) - Math.max(run_start, start));

		if (run[0] - deleted_count > 0) {
			marks_after_deletion.push(run_create(run[0] - deleted_count, run_styles(run)));
		}

		run_start = run_end;
	}

	if (inserted_length === 0) {
		return marks_after_deletion;
	}

	// insert at start: the new run carries the styles both neighbors share. strictly inside a run
	// both neighbors are the halves of that run (so it grows), at the edge of a mark the mark is left
	// out (marks are exclusive). normalization merges the new run with its neighbors
	const split_marks = runs_split_at(marks_after_deletion, start);

	let insertion_index = 0;
	let insertion_start = 0;

	while (insertion_index < split_marks.length && insertion_start + split_marks[insertion_index][0] <= start) {
		insertion_start += split_marks[insertion_index][0];
		insertion_index++;
	}

	const run_before = split_marks[insertion_index - 1];
	const run_after  = split_marks[insertion_index];

	let shared_styles: Style[] = [];

	if (run_before !== undefined && run_after !== undefined) {
		shared_styles = run_styles(run_before).filter((style_before) => {
			return run_styles(run_after).some((style_after) => {
				return style_equal(style_before, style_after);
			});
		});
	}

	split_marks.splice(insertion_index, 0, run_create(inserted_length, shared_styles));

	return split_marks;
}

function marks_spans(marks: Run[], start: number, end: number): MarkSpan[] {
	// a mark is a stretch of consecutive runs carrying an equal style of one type, so a link
	// split by a bold run is still one span
	const spans: MarkSpan[] = [];

	let open_spans = new Map<string, MarkSpan>();
	let run_start  = 0;

	for (const run of marks) {
		const run_end = run_start + run[0];

		const clipped_start = Math.max(run_start, start);
		const clipped_end   = Math.min(run_end, end);

		run_start = run_end;

		if (clipped_start >= clipped_end) {
			continue;
		}

		const next_open_spans = new Map<string, MarkSpan>();

		for (const style of run_styles(run)) {
			const open_span = open_spans.get(style.type);

			if (open_span !== undefined && open_span.end === clipped_start && style_equal(open_span.style, style)) {
				open_span.end = clipped_end;

				next_open_spans.set(style.type, open_span);

				continue;
			}

			const span = {
				style: style,
				start: clipped_start,
				end:   clipped_end,
			};

			spans.push(span);

			next_open_spans.set(style.type, span);
		}

		open_spans = next_open_spans;
	}

	return spans;
}

function block_style(run: Run): Style {
	return run[1] as Style;
}

function block_is_item(style: Style): boolean {
	return style.type === 'item_bullet' || style.type === 'item_number' || style.type === 'item_todo';
}

function block_level(style: Style): number {
	const level = style.level;

	if (typeof level === 'number' && Number.isInteger(level) && level > 0) {
		return level;
	}

	return 0;
}

function block_style_with_level(style: Style, level: number): Style {
	const { level: _previous_level, ...style_without_level } = style;

	if (level <= 0) {
		return style_without_level as Style;
	}

	return { ...style_without_level, level: level } as Style;
}

function block_prefix(style: Style): string {
	const tabs = '\t'.repeat(block_level(style));

	switch (style.type) {
		case 'item_bullet':
			return tabs + MARKER_LIST_ITEM;

		case 'item_number':
			return tabs + MARKER_NUMBER_ITEM;

		case 'item_todo':
			return tabs + (style.checked === true ? MARKER_TODO_ITEM_CHECKED : MARKER_TODO_ITEM);

		default:
			return '';
	}
}

function block_separator(style: Style, next_style: Style | undefined): string {
	if (next_style === undefined) {
		return '';
	}

	// consecutive items of one type are lines of one list, anything else is separated by a blank line
	if (block_is_item(style) && style.type === next_style.type) {
		return '\n';
	}

	return '\n\n';
}

function doc_create(): Doc {
	return {
		text:   '',
		blocks: [[0, { type: 'plain' }]],
		marks:  [],
	};
}

function doc_block_parts(doc: Doc): BlockPart[] {
	let block_start = 0;

	return doc.blocks.map((run, block_index) => {
		const style      = block_style(run);
		const next_run   = doc.blocks[block_index + 1];
		const next_style = next_run === undefined ? undefined : block_style(next_run);
		const block_end  = block_start + run[0];

		const block_part = {
			index:         block_index,
			style:         style,
			start:         block_start,
			content_start: block_start + block_prefix(style).length,
			content_end:   block_end - block_separator(style, next_style).length,
			end:           block_end,
		};

		block_start = block_end;

		return block_part;
	});
}

function doc_block_layout(doc: Doc): BlockLayout[] {
	return doc_block_parts(doc).map((block_part) => {
		return {
			prefix:    block_part.content_start - block_part.start,
			separator: block_part.end - block_part.content_end,
		};
	});
}

function doc_block_index_at(doc: Doc, offset: number): number {
	let block_start = 0;

	for (let block_index = 0; block_index < doc.blocks.length; block_index++) {
		const block_end = block_start + doc.blocks[block_index][0];

		if (offset < block_end) {
			return block_index;
		}

		block_start = block_end;
	}

	return doc.blocks.length - 1;
}

function doc_snap_offset(doc: Doc, offset: number, direction: 'backward' | 'forward'): number {
	// content positions stay, a position inside a prefix or a separator moves to the nearest
	// content edge in the given direction (the first prefix of the doc always moves forward)
	const clamped_offset = util_clamp_number(offset, 0, doc.text.length);
	const block_parts    = doc_block_parts(doc);

	for (const block_part of block_parts) {
		if (clamped_offset < block_part.content_start) {
			if (direction === 'forward' || block_part.index === 0) {
				return block_part.content_start;
			}

			return block_parts[block_part.index - 1].content_end;
		}

		if (clamped_offset <= block_part.content_end) {
			return clamped_offset;
		}
	}

	return block_parts[block_parts.length - 1].content_end;
}

function doc_snap_range(doc: Doc, start: number, end: number): [number, number] {
	const [first_offset, second_offset] = text_clamp_range(doc.text, start, end);

	if (first_offset === second_offset) {
		const snapped_offset = doc_snap_offset(doc, first_offset, 'forward');

		return [snapped_offset, snapped_offset];
	}

	return [
		doc_snap_offset(doc, first_offset, 'backward'),
		doc_snap_offset(doc, second_offset, 'forward'),
	];
}

function doc_relayout(doc: Doc, layout: BlockLayout[]): Doc {
	// layout[i] tells how many characters of block i are currently its prefix and its separator.
	// each is rewritten to what the block styles say, right to left so the block starts computed up
	// front stay valid. structural text inserted into a mark is stripped by normalization
	let text   = doc.text;
	let marks  = doc.marks;
	const blocks = doc.blocks.slice();

	const block_starts: number[] = [];

	let block_start = 0;

	for (const run of doc.blocks) {
		block_starts.push(block_start);

		block_start += run[0];
	}

	const replace_structure = (block_index: number, start: number, end: number, replacement: string): void => {
		if (text.slice(start, end) === replacement) {
			return;
		}

		text  = text.slice(0, start) + replacement + text.slice(end);
		marks = marks_splice(marks, start, end, replacement.length);

		const block_run = blocks[block_index];

		blocks[block_index] = run_create(block_run[0] + replacement.length - (end - start), run_styles(block_run));
	};

	for (let block_index = blocks.length - 1; block_index >= 0; block_index--) {
		const style      = block_style(blocks[block_index]);
		const next_run   = blocks[block_index + 1];
		const next_style = next_run === undefined ? undefined : block_style(next_run);
		const start      = block_starts[block_index];
		const end        = start + doc.blocks[block_index][0];

		replace_structure(block_index, end - layout[block_index].separator, end, block_separator(style, next_style));
		replace_structure(block_index, start, start + layout[block_index].prefix, block_prefix(style));
	}

	return {
		text:   text,
		blocks: blocks,
		marks:  marks,
	};
}

function doc_assert_invariants(doc: Doc): void {
	if (doc.blocks.length === 0) {
		throw new Error('I1 violated: a doc has at least one block');
	}

	for (const block_run of doc.blocks) {
		const is_valid_block_run =
			Array.isArray(block_run) &&
			block_run.length === 2 &&
			Number.isInteger(block_run[0]) &&
			block_run[0] >= 0 &&
			typeof block_style(block_run)?.type === 'string';

		if (!is_valid_block_run) {
			throw new Error(`I1 violated: invalid block run ${JSON.stringify(block_run)}`);
		}
	}

	if (runs_total_length(doc.blocks) !== doc.text.length) {
		throw new Error(`I0 violated: block lengths sum to ${runs_total_length(doc.blocks)} for ${doc.text.length} characters`);
	}

	const block_parts = doc_block_parts(doc);

	for (const block_part of block_parts) {
		const next_block_part = block_parts[block_part.index + 1];
		const prefix          = block_prefix(block_part.style);
		const separator       = block_separator(block_part.style, next_block_part?.style);

		const is_structure_in_text =
			block_part.content_start <= block_part.content_end &&
			doc.text.slice(block_part.start, block_part.content_start) === prefix &&
			doc.text.slice(block_part.content_end, block_part.end) === separator;

		if (!is_structure_in_text) {
			throw new Error(`I1 violated: block ${block_part.index} is not prefix + content + separator`);
		}
	}

	if (doc.text.length === 0 && doc.marks.length > 0) {
		throw new Error('I0 violated: an empty text has no mark runs');
	}

	if (doc.text.length > 0 && runs_total_length(doc.marks) !== doc.text.length) {
		throw new Error(`I0 violated: mark lengths sum to ${runs_total_length(doc.marks)} for ${doc.text.length} characters`);
	}

	doc.marks.forEach((mark_run, run_index) => {
		const is_valid_length = Array.isArray(mark_run) && Number.isInteger(mark_run[0]) && mark_run[0] > 0;

		if (!is_valid_length) {
			throw new Error(`I3 violated: mark run ${run_index} has an invalid length`);
		}

		const styles = run_styles(mark_run);

		styles.forEach((style, style_index) => {
			if (typeof style?.type !== 'string') {
				throw new Error(`I3 violated: mark run ${run_index} has a style without a type`);
			}

			if (style_index > 0 && !(styles[style_index - 1].type < style.type)) {
				throw new Error(`I3 violated: mark run ${run_index} styles are not sorted by type or repeat a type`);
			}
		});

		const previous_run = doc.marks[run_index - 1];

		if (previous_run !== undefined && styles_equal(run_styles(previous_run), styles)) {
			throw new Error(`I3 violated: mark runs ${run_index - 1} and ${run_index} have equal styles`);
		}
	});

	for (const block_part of block_parts) {
		const structural_runs = runs_slice(doc.marks, block_part.start, block_part.content_start).concat(
			runs_slice(doc.marks, block_part.content_end, block_part.end),
		);

		const is_structure_marked = structural_runs.some((mark_run) => {
			return mark_run.length > 1;
		});

		if (is_structure_marked) {
			throw new Error(`I2 violated: a mark covers the prefix or separator of block ${block_part.index}`);
		}
	}
}

function doc_normalize(doc: Doc): Doc {
	if (doc.text.length === 0) {
		return {
			text:   doc.text,
			blocks: doc.blocks,
			marks:  [],
		};
	}

	// one style per type (the later one wins), sorted by type
	let marks = doc.marks.map((mark_run) => {
		const styles_by_type = new Map<string, Style>();

		for (const style of run_styles(mark_run)) {
			styles_by_type.set(style.type, style);
		}

		const sorted_styles = Array.from(styles_by_type.values()).sort((style_a, style_b) => {
			if (style_a.type < style_b.type) {
				return -1;
			}

			if (style_a.type > style_b.type) {
				return 1;
			}

			return 0;
		});

		return run_create(mark_run[0], sorted_styles);
	});

	// prefixes and separators are never marked
	for (const block_part of doc_block_parts(doc)) {
		marks = runs_map_range(marks, block_part.start, block_part.content_start, () => []);
		marks = runs_map_range(marks, block_part.content_end, block_part.end, () => []);
	}

	return {
		text:   doc.text,
		blocks: doc.blocks,
		marks:  runs_merge(marks),
	};
}

function doc_replace_range(doc: Doc, start: number, end: number, inserted: string): Doc {
	// every text edit is a replace of [start, end) + `inserted`
	//     typing/paste   -> start === end, inserted non-empty (pure insertion)
	//     backspace/cut  -> inserted === '' (pure deletion)
	//     overwrite      -> both
	// the range is snapped to content positions first, so a deletion touching a separator or a
	// prefix takes the whole of both, which joins the two blocks (the first keeps its style).
	// an inserted "\n" is a soft break, it never creates a block
	const [first_offset, second_offset] = doc_snap_range(doc, start, end);

	const block_parts  = doc_block_parts(doc);
	const block_layout = doc_block_layout(doc);

	const first_block_index = doc_block_index_at(doc, first_offset);
	const last_block_index  = doc_block_index_at(doc, second_offset);

	const first_block_part = block_parts[first_block_index];
	const last_block_part  = block_parts[last_block_index];

	const joined_block_length =
		(first_offset - first_block_part.start) +
		inserted.length +
		(last_block_part.end - second_offset);

	const edited_blocks = doc.blocks.slice();
	const edited_layout = block_layout.slice();

	edited_blocks.splice(
		first_block_index,
		last_block_index - first_block_index + 1,
		run_create(joined_block_length, [first_block_part.style]),
	);

	edited_layout.splice(
		first_block_index,
		last_block_index - first_block_index + 1,
		{
			prefix:    block_layout[first_block_index].prefix,
			separator: block_layout[last_block_index].separator,
		},
	);

	const edited_doc = {
		text:   doc.text.slice(0, first_offset) + inserted + doc.text.slice(second_offset),
		blocks: edited_blocks,
		marks:  marks_splice(doc.marks, first_offset, second_offset, inserted.length),
	};

	// a join can change the separator after the joined block (item + plain needs a blank line)
	return doc_normalize(doc_relayout(edited_doc, edited_layout));
}

function doc_block_split(doc: Doc, offset: number, style?: Style): Doc {
	// splits the block at a content position: the left part keeps its prefix and gets a new
	// separator, the right part keeps the old separator and gets a prefix for its style
	const split_offset = doc_snap_offset(doc, offset, 'forward');
	const block_index  = doc_block_index_at(doc, split_offset);
	const block_part   = doc_block_parts(doc)[block_index];
	const block_layout = doc_block_layout(doc);

	const edited_blocks = doc.blocks.slice();
	const edited_layout = block_layout.slice();

	edited_blocks.splice(
		block_index,
		1,
		run_create(split_offset - block_part.start, [block_part.style]),
		run_create(block_part.end - split_offset, [style ?? block_part.style]),
	);

	edited_layout.splice(
		block_index,
		1,
		{ prefix: block_layout[block_index].prefix, separator: 0 },
		{ prefix: 0, separator: block_layout[block_index].separator },
	);

	return doc_normalize(doc_relayout({
		text:   doc.text,
		blocks: edited_blocks,
		marks:  doc.marks,
	}, edited_layout));
}

function doc_block_set(doc: Doc, block_index: number, style: Style): Doc {
	const is_valid_block_index =
		Number.isInteger(block_index) &&
		block_index >= 0 &&
		block_index < doc.blocks.length;

	if (!is_valid_block_index) {
		throw new RangeError(`block_index ${block_index} is outside 0..${doc.blocks.length - 1}`);
	}

	// the layout is taken before the change, it describes the text as it is now
	const block_layout  = doc_block_layout(doc);
	const edited_blocks = doc.blocks.slice();

	edited_blocks[block_index] = run_create(doc.blocks[block_index][0], [style]);

	return doc_normalize(doc_relayout({
		text:   doc.text,
		blocks: edited_blocks,
		marks:  doc.marks,
	}, block_layout));
}

function doc_mark_add_range(doc: Doc, start: number, end: number, style: Style): Doc {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const marks = runs_map_range(doc.marks, range_start, range_end, (styles) => {
		return styles
			.filter((existing_style) => {
				return existing_style.type !== style.type;
			})
			.concat([style]);
	});

	return doc_normalize({
		text:   doc.text,
		blocks: doc.blocks,
		marks:  marks,
	});
}

function doc_mark_remove_range(doc: Doc, start: number, end: number, type: string): Doc {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const marks = runs_map_range(doc.marks, range_start, range_end, (styles) => {
		return styles.filter((existing_style) => {
			return existing_style.type !== type;
		});
	});

	return doc_normalize({
		text:   doc.text,
		blocks: doc.blocks,
		marks:  marks,
	});
}

function doc_mark_is_range_fully_marked(doc: Doc, start: number, end: number, type: string): boolean {
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	let has_content_in_range = false;

	// only content counts, prefixes and separators are never marked
	for (const block_part of doc_block_parts(doc)) {
		const segment_start = Math.max(range_start, block_part.content_start);
		const segment_end   = Math.min(range_end, block_part.content_end);

		if (segment_start >= segment_end) {
			continue;
		}

		has_content_in_range = true;

		const is_segment_marked = runs_slice(doc.marks, segment_start, segment_end).every((mark_run) => {
			return run_styles(mark_run).some((style) => {
				return style.type === type;
			});
		});

		if (!is_segment_marked) {
			return false;
		}
	}

	return has_content_in_range;
}

function doc_mark_toggle_range(doc: Doc, start: number, end: number, style: Style): Doc {
	if (doc_mark_is_range_fully_marked(doc, start, end, style.type)) {
		return doc_mark_remove_range(doc, start, end, style.type);
	}

	return doc_mark_add_range(doc, start, end, style);
}

function doc_mark_at(doc: Doc, offset: number, type: string): MarkSpan | null {
	// the mark covering offset, or the one ending at it (a caret right after a link)
	const spans_of_type = marks_spans(doc.marks, 0, doc.text.length).filter((span) => {
		return span.style.type === type;
	});

	const covering_span = spans_of_type.find((span) => {
		return span.start <= offset && offset < span.end;
	});

	const ending_span = spans_of_type.find((span) => {
		return span.end === offset;
	});

	return covering_span ?? ending_span ?? null;
}

function doc_segments(doc: Doc): BlockSegment[] {
	return doc_block_parts(doc).map((block_part) => {
		return {
			style:   block_part.style,
			content: doc.text.slice(block_part.content_start, block_part.content_end),
			marks:   runs_slice(doc.marks, block_part.content_start, block_part.content_end),
		};
	});
}

function doc_build(segments: BlockSegment[]): Doc {
	if (segments.length === 0) {
		return doc_create();
	}

	let text = '';

	const blocks: Run[] = [];
	const marks:  Run[] = [];

	segments.forEach((segment, segment_index) => {
		const prefix    = block_prefix(segment.style);
		const separator = block_separator(segment.style, segments[segment_index + 1]?.style);

		text += prefix + segment.content + separator;

		blocks.push(run_create(prefix.length + segment.content.length + separator.length, [segment.style]));

		marks.push([prefix.length]);

		if (runs_total_length(segment.marks) === segment.content.length) {
			marks.push(...segment.marks);
		} else {
			marks.push([segment.content.length]);
		}

		marks.push([separator.length]);
	});

	return doc_normalize({
		text:   text,
		blocks: blocks,
		marks:  marks,
	});
}

function doc_slice(doc: Doc, start: number, end: number): Doc {
	// the content of [start, end) as a doc of its own, one block per block touched
	const [range_start, range_end] = text_clamp_range(doc.text, start, end);

	const segments: BlockSegment[] = [];

	for (const block_part of doc_block_parts(doc)) {
		const segment_start = Math.max(range_start, block_part.content_start);
		const segment_end   = Math.min(range_end, block_part.content_end);

		const is_empty_block_inside_range =
			range_start < range_end &&
			block_part.content_start === block_part.content_end &&
			range_start <= block_part.content_start &&
			block_part.content_end <= range_end;

		if (segment_start < segment_end || is_empty_block_inside_range) {
			segments.push({
				style:   block_part.style,
				content: doc.text.slice(segment_start, segment_end),
				marks:   runs_slice(doc.marks, segment_start, segment_end),
			});
		}
	}

	return doc_build(segments);
}

function doc_from_plain_text(text: string): Doc {
	// blank lines separate paragraphs, lines starting with an item prefix are items, any other
	// line continues the current paragraph (a soft break). headings and other types without a
	// prefix are never detected
	const segments: BlockSegment[] = [];

	let paragraph_lines: string[] = [];

	const flush_paragraph = (): void => {
		if (paragraph_lines.length === 0) {
			return;
		}

		segments.push({
			style:   { type: 'plain' },
			content: paragraph_lines.join('\n'),
			marks:   [],
		});

		paragraph_lines = [];
	};

	for (const line of text_normalize_line_endings(text).split('\n')) {
		let level = 0;

		while (line[level] === '\t') {
			level++;
		}

		const line_after_tabs = line.slice(level);

		let item_style: Style | null = null;
		let item_marker = '';

		if (line_after_tabs.startsWith(MARKER_LIST_ITEM)) {
			item_style  = block_style_with_level({ type: 'item_bullet' }, level);
			item_marker = MARKER_LIST_ITEM;
		} else if (line_after_tabs.startsWith(MARKER_NUMBER_ITEM)) {
			item_style  = block_style_with_level({ type: 'item_number' }, level);
			item_marker = MARKER_NUMBER_ITEM;
		} else if (line_after_tabs.startsWith(MARKER_TODO_ITEM)) {
			item_style  = block_style_with_level({ type: 'item_todo' }, level);
			item_marker = MARKER_TODO_ITEM;
		} else if (line_after_tabs.startsWith(MARKER_TODO_ITEM_CHECKED)) {
			item_style  = { ...block_style_with_level({ type: 'item_todo' }, level), checked: true };
			item_marker = MARKER_TODO_ITEM_CHECKED;
		}

		if (item_style !== null) {
			flush_paragraph();

			segments.push({
				style:   item_style,
				content: line_after_tabs.slice(item_marker.length),
				marks:   [],
			});

			continue;
		}

		if (line.trim() === '') {
			flush_paragraph();

			continue;
		}

		paragraph_lines.push(line);
	}

	flush_paragraph();

	return doc_build(segments);
}

function doc_insert_fragment_with_caret(
	doc:                           Doc,
	start:                         number,
	end:                           number,
	fragment:                      Doc,
	should_take_first_block_style: boolean = true,
): { doc: Doc; caret: number } {
	// the first fragment block continues the block at the caret, every next one is split off.
	// the first block style is only taken at the start of a block when the fragment has several
	// blocks or the block is empty, so pasting a word out of a heading does not make a heading
	const [replace_start] = doc_snap_range(doc, start, end);

	let edited_doc  = doc_replace_range(doc, start, end, '');
	let caret       = replace_start;
	let block_index = doc_block_index_at(edited_doc, caret);

	const segments   = doc_segments(fragment);
	const block_part = doc_block_parts(edited_doc)[block_index];

	const is_at_content_start = caret === block_part.content_start;
	const is_block_empty      = block_part.content_start === block_part.content_end;

	if (should_take_first_block_style && is_at_content_start && (segments.length > 1 || is_block_empty)) {
		edited_doc = doc_block_set(edited_doc, block_index, segments[0].style);
		caret      = doc_block_parts(edited_doc)[block_index].content_start;
	}

	segments.forEach((segment, segment_index) => {
		if (segment_index > 0) {
			edited_doc = doc_block_split(edited_doc, caret, segment.style);

			block_index++;

			caret = doc_block_parts(edited_doc)[block_index].content_start;
		}

		if (segment.content.length === 0) {
			return;
		}

		edited_doc = doc_replace_range(edited_doc, caret, caret, segment.content);

		// the pasted marks go on top of what the inserted text took from its neighbors
		const inherited_styles = run_styles(runs_slice(edited_doc.marks, caret, caret + 1)[0]);

		const pasted_marks = segment.marks.map((mark_run) => {
			const pasted_styles = run_styles(mark_run);

			const kept_styles = inherited_styles.filter((style) => {
				return !pasted_styles.some((pasted_style) => pasted_style.type === style.type);
			});

			return run_create(mark_run[0], kept_styles.concat(pasted_styles));
		});

		edited_doc = doc_normalize({
			text:   edited_doc.text,
			blocks: edited_doc.blocks,
			marks:  runs_replace_range(edited_doc.marks, caret, caret + segment.content.length, pasted_marks),
		});

		caret += segment.content.length;
	});

	return {
		doc:   edited_doc,
		caret: caret,
	};
}

function doc_insert_fragment(doc: Doc, start: number, end: number, fragment: Doc): Doc {
	return doc_insert_fragment_with_caret(doc, start, end, fragment).doc;
}

function render_to_html(style: Style, inner_html: string, block: BlockRenderContext | null): string {
	switch (style.type) {
		case 'plain':
			return `<p ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}">${inner_html}</p>`;

		case 'heading':
			return `<h2 ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}">${inner_html}</h2>`;

		case 'subheading':
			return `<h3 ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}">${inner_html}</h3>`;

		case 'code':
			return `<code ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}">${inner_html}</code>`;

		case 'item_bullet': {
			const list_open  = block!.previous_type === 'item_bullet' ? '' : '<ul>';
			const list_close = block!.next_type === 'item_bullet' ? '' : '</ul>';

			return `${list_open}<li ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}" style="--level: ${block_level(style)}">${inner_html}</li>${list_close}`;
		}

		case 'item_number': {
			const list_open  = block!.previous_type === 'item_number' ? '' : '<ol>';
			const list_close = block!.next_type === 'item_number' ? '' : '</ol>';

			return `${list_open}<li ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}" style="--level: ${block_level(style)}" value="${block!.item_number}">${inner_html}</li>${list_close}`;
		}

		case 'item_todo': {
			const list_open  = block!.previous_type === 'item_todo' ? '' : '<ul>';
			const list_close = block!.next_type === 'item_todo' ? '' : '</ul>';
			const is_checked = style.checked === true ? 'true' : 'false';

			return `${list_open}<li ${ATTRIBUTE_BLOCK_INDEX}="${block!.index}" data-type="todo" data-checked="${is_checked}" style="--level: ${block_level(style)}">${inner_html}</li>${list_close}`;
		}

		case 'bold':
			return `<strong>${inner_html}</strong>`;

		case 'italic':
			return `<em>${inner_html}</em>`;

		case 'link':
			return `<a href="${util_escape_html(String(style.href ?? ''))}">${inner_html}</a>`;

		default:
			if (block === null) {
				return `<span data-type="${util_escape_html(style.type)}">${inner_html}</span>`;
			}

			return `<div data-type="${util_escape_html(style.type)}" ${ATTRIBUTE_BLOCK_INDEX}="${block.index}">${inner_html}</div>`;
	}
}

function render_doc_to_html(doc: Doc): string {
	let doc_html = '';

	// numbers count the consecutive number items at the same level: a shallower item restarts
	// the deeper levels, any other block restarts all of them
	let item_numbers: number[] = [];

	const block_parts = doc_block_parts(doc);

	const render_marked_range = (text: string, range_start: number, range_end: number, spans: MarkSpan[]): string => {
		const spans_in_range = spans.filter((span) => {
			return span.start < range_end && span.end > range_start;
		});

		if (spans_in_range.length === 0) {
			return util_escape_html(text.slice(range_start, range_end)).replaceAll('\n', `<br ${ATTRIBUTE_SOFT_BREAK}>`);
		}

		const get_mark_wrap_rank = (span: MarkSpan): number => {
			const rank = MARK_WRAP_ORDER.indexOf(span.style.type);

			if (rank === -1) {
				return MARK_WRAP_ORDER.length;
			}

			return rank;
		};

		// the outermost span claims its whole range first, so a link is one <a> even when bold starts or ends inside it.
		// the text before, inside and after that span is then rendered with the remaining spans (cut at its edges),
		// which is why this recurses: every level peels off one span until only plain text is left
		const outermost_span = spans_in_range.reduce((current_outermost, candidate) => {
			const rank_difference = get_mark_wrap_rank(candidate) - get_mark_wrap_rank(current_outermost);

			if (rank_difference !== 0) {
				return rank_difference < 0 ? candidate : current_outermost;
			}

			if (candidate.start !== current_outermost.start) {
				return candidate.start < current_outermost.start ? candidate : current_outermost;
			}

			return candidate.end > current_outermost.end ? candidate : current_outermost;
		});

		const remaining_spans = spans_in_range.filter((span) => {
			return span !== outermost_span;
		});

		const marked_start = Math.max(range_start, outermost_span.start);
		const marked_end   = Math.min(range_end, outermost_span.end);

		const html_before_span = render_marked_range(text, range_start, marked_start, remaining_spans);
		const html_inside_span = render_marked_range(text, marked_start, marked_end, remaining_spans);
		const html_after_span  = render_marked_range(text, marked_end, range_end, remaining_spans);

		return html_before_span + render_to_html(outermost_span.style, html_inside_span, null) + html_after_span;
	}

	for (const block_part of block_parts) {
		const style = block_part.style;
		const level = block_level(style);

		if (style.type === 'item_number') {
			item_numbers        = item_numbers.slice(0, level + 1);
			item_numbers[level] = (item_numbers[level] ?? 0) + 1;
		} else {
			item_numbers = [];
		}

		// an empty block needs a <br> to keep its height and hold the caret, a trailing soft
		// break needs a second <br> to show the empty line after it
		let content_html = '<br>';

		if (block_part.content_start < block_part.content_end) {
			content_html = render_marked_range(
				doc.text,
				block_part.content_start,
				block_part.content_end,
				marks_spans(doc.marks, block_part.content_start, block_part.content_end),
			);

			if (doc.text[block_part.content_end - 1] === '\n') {
				content_html += '<br>';
			}
		}

		doc_html += render_to_html(style, content_html, {
			index:         block_part.index,
			previous_type: block_parts[block_part.index - 1]?.style.type ?? '',
			next_type:     block_parts[block_part.index + 1]?.style.type ?? '',
			item_number:   item_numbers[level] ?? 0,
		});
	}

	return doc_html;
}

function dom_find_block_element(root_element: HTMLElement, node: Node): HTMLElement | null {
	const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;

	const block_element = element?.closest(`[${ATTRIBUTE_BLOCK_INDEX}]`) ?? null;

	if (block_element === null || !root_element.contains(block_element)) {
		return null;
	}

	return block_element as HTMLElement;
}

function dom_read_block_content(block_element: Element): string {
	const content_walker = document.createTreeWalker(block_element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

	let content = '';

	while (content_walker.nextNode() !== null) {
		const walked_node = content_walker.currentNode;

		if (walked_node.nodeType === Node.TEXT_NODE) {
			content += walked_node.textContent ?? '';
		} else if ((walked_node as Element).hasAttribute(ATTRIBUTE_SOFT_BREAK)) {
			content += '\n';
		}
	}

	return content;
}

function dom_position_to_offset(root_element: HTMLElement, doc: Doc, node: Node, node_offset: number): number {
	const block_parts   = doc_block_parts(doc);
	const block_element = dom_find_block_element(root_element, node);

	if (block_element === null) {
		// a position between blocks (in the editor area or a list element) maps to the start of
		// the first block after it, or the end of the last block
		const position_range = document.createRange();

		position_range.setStart(node, node_offset);

		const block_elements = Array.from(root_element.querySelectorAll(`[${ATTRIBUTE_BLOCK_INDEX}]`));

		const next_block_element = block_elements.find((candidate) => {
			return position_range.comparePoint(candidate, 0) >= 0;
		});

		if (next_block_element === undefined) {
			return block_parts[block_parts.length - 1].content_end;
		}

		const next_block_part = block_parts[Number(next_block_element.getAttribute(ATTRIBUTE_BLOCK_INDEX))];

		return next_block_part?.content_start ?? 0;
	}

	const block_part = block_parts[Number(block_element.getAttribute(ATTRIBUTE_BLOCK_INDEX))];

	if (block_part === undefined) {
		return 0;
	}

	// measures the text between the start of the block and the position, which ignores the mark elements in between
	const range_from_block_start_to_position = document.createRange();

	range_from_block_start_to_position.setStart(block_element, 0);
	range_from_block_start_to_position.setEnd(node, node_offset);

	// soft breaks are br elements without text, so they are counted separately
	const soft_break_count = range_from_block_start_to_position.cloneContents().querySelectorAll(`br[${ATTRIBUTE_SOFT_BREAK}]`).length;

	const offset_within_content = range_from_block_start_to_position.toString().length + soft_break_count;

	return block_part.content_start + Math.min(offset_within_content, block_part.content_end - block_part.content_start);
}

function dom_find_position_in_block(block_element: Element, offset_within_content: number): DOMPosition | null {
	const content_walker = document.createTreeWalker(block_element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

	let consumed_length = 0;

	while (content_walker.nextNode() !== null) {
		const walked_node = content_walker.currentNode;

		if (walked_node.nodeType === Node.TEXT_NODE) {
			const text_length = (walked_node.textContent ?? '').length;

			if (offset_within_content <= consumed_length + text_length) {
				return {
					node:   walked_node,
					offset: offset_within_content - consumed_length,
				};
			}

			consumed_length += text_length;

			continue;
		}

		if (!(walked_node as Element).hasAttribute(ATTRIBUTE_SOFT_BREAK)) {
			continue;
		}

		consumed_length += 1;

		if (offset_within_content === consumed_length) {
			const parent_node = walked_node.parentNode as Node;

			return {
				node:   parent_node,
				offset: Array.prototype.indexOf.call(parent_node.childNodes, walked_node) + 1,
			};
		}
	}

	return null;
}

function dom_offset_to_position(root_element: HTMLElement, doc: Doc, offset: number): DOMPosition {
	const snapped_offset = doc_snap_offset(doc, offset, 'forward');
	const block_index    = doc_block_index_at(doc, snapped_offset);
	const block_part     = doc_block_parts(doc)[block_index];
	const block_element  = root_element.querySelector(`[${ATTRIBUTE_BLOCK_INDEX}="${block_index}"]`);

	if (block_element === null) {
		return {
			node:   root_element,
			offset: 0,
		};
	}

	const dom_position = dom_find_position_in_block(block_element, snapped_offset - block_part.content_start);

	if (dom_position !== null) {
		return dom_position;
	}

	// an empty block: the caret goes before its <br>
	return {
		node:   block_element,
		offset: 0,
	};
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

		this.editor_area = document.createElement(TAG_NAME_EDITOR_AREA);

		this.editor_area.contentEditable = 'true';

		this.editor_area.addEventListener('beforeinput',      this.handle_before_input);
		this.editor_area.addEventListener('keydown',          this.handle_key_down);
		this.editor_area.addEventListener('copy',             this.handle_copy);
		this.editor_area.addEventListener('cut',              this.handle_copy);
		this.editor_area.addEventListener('paste',            this.handle_paste);
		this.editor_area.addEventListener('compositionstart', this.handle_composition_start);
		this.editor_area.addEventListener('compositionend',   this.handle_composition_end);
	}

	connectedCallback(): void {
		// in case the DOM element is moved the eventListener is reattached but the inner DOM not rebuilt
		if (this.editor_area.parentElement === this) {
			document.addEventListener('selectionchange', this.handle_selection_change);
			return;
		}

		const root_node = this.getRootNode() as Document | ShadowRoot;
		const default_style_sheet: CSSStyleSheet = new CSSStyleSheet();

		default_style_sheet.replaceSync(DEFAULT_STYLES);

		if (!root_node.adoptedStyleSheets.includes(default_style_sheet)) {
			root_node.adoptedStyleSheets = [...root_node.adoptedStyleSheets, default_style_sheet];
		}

		const initial_text = (this.textContent ?? '').trim();

		this.replaceChildren();

		const toolbar_element = document.createElement(TAG_NAME_EDITOR_TOOLBAR);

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

		let initial_doc: Doc;

		// without blocks the text is imported as plain text, which can not carry marks
		if (blocks_json === null) {
			initial_doc = doc_from_plain_text(initial_text);
		} else {
			let initial_marks: Run[] = initial_text.length > 0 ? [[initial_text.length]] : [];

			if (marks_json !== null) {
				initial_marks = JSON.parse(marks_json) as Run[];
			}

			initial_doc = doc_normalize({
				text:   initial_text,
				blocks: JSON.parse(blocks_json) as Run[],
				marks:  initial_marks,
			});
		}

		doc_assert_invariants(initial_doc);

		this.current_doc           = initial_doc;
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

	private read_selection_from_dom(doc: Doc): Selection | null {
		const selection_endpoints = this.read_dom_selection_endpoints();

		if (selection_endpoints === null) {
			return null;
		}

		return {
			anchor: dom_position_to_offset(
				this.editor_area,
				doc,
				selection_endpoints.anchor_node,
				selection_endpoints.anchor_offset,
			),
			focus: dom_position_to_offset(
				this.editor_area,
				doc,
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
			this.current_doc,
			this.current_selection.anchor,
		);

		const focus_position = dom_offset_to_position(
			this.editor_area,
			this.current_doc,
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

	private map_offset_to_doc(offset: number, doc_before: Doc, doc_after: Doc): number {
		// block changes rewrite prefixes and separators, so an offset is carried over as a position
		// inside the content of the same block
		if (doc_before.blocks.length !== doc_after.blocks.length) {
			return doc_snap_offset(doc_after, offset, 'forward');
		}

		const block_index = doc_block_index_at(doc_before, offset);
		const part_before = doc_block_parts(doc_before)[block_index];
		const part_after  = doc_block_parts(doc_after)[block_index];

		const offset_within_content = util_clamp_number(
			offset - part_before.content_start,
			0,
			part_after.content_end - part_after.content_start,
		);

		return part_after.content_start + offset_within_content;
	}

	private apply_doc_change(changed_doc: Doc, selection_after_change?: Selection): void {
		this.typing_run_end_offset = null;

		this.record_history_snapshot();

		this.current_selection = selection_after_change ?? {
			anchor: this.map_offset_to_doc(this.current_selection.anchor, this.current_doc, changed_doc),
			focus:  this.map_offset_to_doc(this.current_selection.focus, this.current_doc, changed_doc),
		};

		this.current_doc = changed_doc;

		this.render_and_restore_selection();
	}

	private apply_text_edit(text_edit: TextEdit, selection_after_edit?: Selection): void {
		const [edit_start] = doc_snap_range(this.current_doc, text_edit.start, text_edit.end);

		const edited_doc = doc_replace_range(
			this.current_doc,
			text_edit.start,
			text_edit.end,
			text_edit.inserted,
		);

		const caret_offset = edit_start + text_edit.inserted.length;

		// undo steps are grouped into word steps
		const is_single_character_typing =
			text_edit.start === text_edit.end &&
			text_edit.inserted.length === 1 &&
			text_edit.inserted !== '\n';

		const is_whitespace_typed = /\s/.test(text_edit.inserted);

		const is_new_word_starting =
			this.typing_run_last_character_was_whitespace &&
			!is_whitespace_typed;

		const continues_typing_run =
			is_single_character_typing &&
			this.typing_run_end_offset === edit_start &&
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

		this.current_doc       = edited_doc;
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

	private get_selected_block_indexes(): number[] {
		const [selection_start, selection_end] = this.get_selected_range();

		const first_block_index = doc_block_index_at(this.current_doc, selection_start);

		let last_block_index = doc_block_index_at(this.current_doc, selection_end);

		// a triple click ends the selection at the start of the next block, which is not selected
		const ends_at_start_of_next_block =
			last_block_index > first_block_index &&
			selection_end === doc_block_parts(this.current_doc)[last_block_index].content_start;

		if (ends_at_start_of_next_block) {
			last_block_index--;
		}

		const block_indexes: number[] = [];

		for (let block_index = first_block_index; block_index <= last_block_index; block_index++) {
			block_indexes.push(block_index);
		}

		return block_indexes;
	}

	private toggle_mark_on_selection(style: Style): void {
		const [selection_start, selection_end] = this.get_selected_range_or_word_at_caret();

		if (selection_start === selection_end) {
			return;
		}

		this.apply_doc_change(
			doc_mark_toggle_range(this.current_doc, selection_start, selection_end, style),
			this.current_selection,
		);
	}

	private toggle_link_on_selection(): void {
		const [selection_start, selection_end] = this.get_selected_range_or_word_at_caret();

		if (selection_start === selection_end) {
			return;
		}

		const is_already_linked = doc_mark_is_range_fully_marked(
			this.current_doc,
			selection_start,
			selection_end,
			'link',
		);

		if (is_already_linked) {
			this.toggle_mark_on_selection({ type: 'link' });

			return;
		}

		const href = window.prompt('link url');

		if (href === null || href === '') {
			return;
		}

		this.toggle_mark_on_selection({ type: 'link', href: href });
	}

	private set_block_style_on_selection(style: Style): void {
		let changed_doc = this.current_doc;

		for (const block_index of this.get_selected_block_indexes()) {
			changed_doc = doc_block_set(changed_doc, block_index, style);
		}

		this.apply_doc_change(changed_doc);
	}

	private toggle_item_on_selection(item_type: string): void {
		// blocks that are all items of this type turn back into plain blocks, otherwise every block
		// becomes an item of this type (an item keeps its level)
		const block_indexes = this.get_selected_block_indexes();

		const is_every_block_this_item = block_indexes.every((block_index) => {
			return block_style(this.current_doc.blocks[block_index]).type === item_type;
		});

		let changed_doc = this.current_doc;

		for (const block_index of block_indexes) {
			const current_style = block_style(changed_doc.blocks[block_index]);

			let next_style: Style = { type: 'plain' };

			if (!is_every_block_this_item) {
				next_style = block_style_with_level({ type: item_type }, block_level(current_style));
			}

			changed_doc = doc_block_set(changed_doc, block_index, next_style);
		}

		this.apply_doc_change(changed_doc);
	}

	private toggle_todo_checked(block_indexes: number[]): void {
		// todos that are all checked are unchecked, otherwise every todo is checked. other blocks
		// are left alone
		const todo_indexes = block_indexes.filter((block_index) => {
			return block_style(this.current_doc.blocks[block_index]).type === 'item_todo';
		});

		const is_every_todo_checked = todo_indexes.every((block_index) => {
			return block_style(this.current_doc.blocks[block_index]).checked === true;
		});

		let changed_doc = this.current_doc;

		for (const block_index of todo_indexes) {
			const { checked: _checked, ...unchecked_style } = block_style(changed_doc.blocks[block_index]);

			let next_style = unchecked_style as Style;

			if (!is_every_todo_checked) {
				next_style = { ...unchecked_style, checked: true } as Style;
			}

			changed_doc = doc_block_set(changed_doc, block_index, next_style);
		}

		this.apply_doc_change(changed_doc);
	}

	private change_item_levels_on_selection(level_change: number): boolean {
		let changed_doc   = this.current_doc;
		let has_any_items = false;

		for (const block_index of this.get_selected_block_indexes()) {
			const current_style = block_style(changed_doc.blocks[block_index]);

			if (!block_is_item(current_style)) {
				continue;
			}

			has_any_items = true;

			const next_level = Math.max(0, block_level(current_style) + level_change);

			changed_doc = doc_block_set(changed_doc, block_index, block_style_with_level(current_style, next_level));
		}

		if (has_any_items) {
			this.apply_doc_change(changed_doc);
		}

		return has_any_items;
	}

	private insert_paragraph(start: number, end: number): void {
		// enter: splits the block at the caret. an empty item ends the list instead, and splitting a
		// heading (or any other non-item block) at its edge leaves the empty part a plain block
		const [caret] = doc_snap_range(this.current_doc, start, end);

		let changed_doc = start === end ? this.current_doc : doc_replace_range(this.current_doc, start, end, '');

		const block_index = doc_block_index_at(changed_doc, caret);
		const block_part  = doc_block_parts(changed_doc)[block_index];
		const style       = block_part.style;

		const is_block_empty = block_part.content_start === block_part.content_end;

		if (block_is_item(style) && is_block_empty) {
			changed_doc = doc_block_set(changed_doc, block_index, { type: 'plain' });

			const caret_after_change = doc_block_parts(changed_doc)[block_index].content_start;

			this.apply_doc_change(changed_doc, { anchor: caret_after_change, focus: caret_after_change });

			return;
		}

		const is_plain_split_needed = !block_is_item(style) && style.type !== 'plain';

		const is_left_part_plain  = is_plain_split_needed && caret === block_part.content_start && !is_block_empty;
		const is_right_part_plain = is_plain_split_needed && !is_left_part_plain && caret === block_part.content_end;

		let right_style = style;

		if (is_right_part_plain) {
			right_style = { type: 'plain' };
		} else if (style.type === 'item_todo') {
			const { checked: _checked, ...unchecked_style } = style;

			right_style = unchecked_style as Style;
		}

		changed_doc = doc_block_split(changed_doc, caret, right_style);

		if (is_left_part_plain) {
			changed_doc = doc_block_set(changed_doc, block_index, { type: 'plain' });
		}

		const caret_after_change = doc_block_parts(changed_doc)[block_index + 1].content_start;

		this.apply_doc_change(changed_doc, { anchor: caret_after_change, focus: caret_after_change });
	}

	private delete_backward_at_item_start(caret: number): boolean {
		// backspace at the start of an item that follows an item of the same type joins the two,
		// like at the start of any other block: that is a regular deletion over the separator, so
		// it is left to the text edit. otherwise the item is outdented, or turned into a plain
		// block at level 0
		const block_index = doc_block_index_at(this.current_doc, caret);
		const block_parts = doc_block_parts(this.current_doc);
		const block_part  = block_parts[block_index];
		const style       = block_part.style;

		if (caret !== block_part.content_start || !block_is_item(style)) {
			return false;
		}

		const previous_style = block_parts[block_index - 1]?.style;

		if (previous_style?.type === style.type) {
			return false;
		}

		let next_style: Style = { type: 'plain' };

		if (block_level(style) > 0) {
			next_style = block_style_with_level(style, block_level(style) - 1);
		}

		const changed_doc        = doc_block_set(this.current_doc, block_index, next_style);
		const caret_after_change = doc_block_parts(changed_doc)[block_index].content_start;

		this.apply_doc_change(changed_doc, { anchor: caret_after_change, focus: caret_after_change });

		return true;
	}

	private read_plain_text_from_input_event(event: InputEvent): string {
		if (event.dataTransfer !== null) {
			return text_normalize_line_endings(event.dataTransfer.getData('text/plain'));
		}

		return text_normalize_line_endings(event.data ?? '');
	}

	private read_doc_from_clipboard(clipboard_data: DataTransfer): Doc | undefined {
		const copied_doc_json = clipboard_data.getData(CLIPBOARD_MIME_TYPE);

		if (copied_doc_json === '') {
			return undefined;
		}

		try {
			const copied_doc = JSON.parse(copied_doc_json) as Doc;

			doc_assert_invariants(copied_doc);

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
				this.current_doc,
				target_range.startContainer,
				target_range.startOffset,
			);

			const end_offset = dom_position_to_offset(
				this.editor_area,
				this.current_doc,
				target_range.endContainer,
				target_range.endOffset,
			);

			return [Math.min(start_offset, end_offset), Math.max(start_offset, end_offset)];
		}

		const dom_selection = this.read_selection_from_dom(this.current_doc) ?? this.current_selection;

		return [
			Math.min(dom_selection.anchor, dom_selection.focus),
			Math.max(dom_selection.anchor, dom_selection.focus),
		];
	}

	private build_text_edit_from_input_event(event: InputEvent, start_offset: number, end_offset: number): TextEdit | null {
		switch (event.inputType) {
			case 'insertText':
			case 'insertReplacementText':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: text_normalize_line_endings(event.data ?? ''),
				};

			case 'insertLineBreak':
				return {
					start:    start_offset,
					end:      end_offset,
					inserted: '\n',
				};

			case 'insertFromDrop':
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

			case 'deleteByDrag':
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
			case 'toggle_bold':
				this.toggle_mark_on_selection({ type: 'bold' });
				break;

			case 'toggle_italic':
				this.toggle_mark_on_selection({ type: 'italic' });
				break;

			case 'toggle_link':
				this.toggle_link_on_selection();
				break;

			case 'set_plain':
				this.set_block_style_on_selection({ type: 'plain' });
				break;

			case 'set_code':
				this.set_block_style_on_selection({ type: 'code' });
				break;

			case 'set_heading':
				this.set_block_style_on_selection({ type: 'heading' });
				break;

			case 'set_subheading':
				this.set_block_style_on_selection({ type: 'subheading' });
				break;

			case 'toggle_item_bullet':
				this.toggle_item_on_selection('item_bullet');
				break;

			case 'toggle_item_number':
				this.toggle_item_on_selection('item_number');
				break;

			case 'toggle_item_todo':
				this.toggle_item_on_selection('item_todo');
				break;

			case 'toggle_todo_done':
				this.toggle_todo_checked(this.get_selected_block_indexes());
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
				inserted: '\n',
			});

			return;
		}

		// tab only indents items, elsewhere it keeps its default (moving the focus)
		const is_plain_tab = event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey;

		if (is_plain_tab) {
			if (this.change_item_levels_on_selection(event.shiftKey ? -1 : 1)) {
				event.preventDefault();
			}

			return;
		}

		const is_modifier_pressed = event.metaKey || event.ctrlKey;

		if (!is_modifier_pressed || event.altKey) {
			return;
		}

		const pressed_key = event.key.toLowerCase();

		const is_undo_shortcut = pressed_key === 'z' && !event.shiftKey;
		const is_redo_shortcut = (pressed_key === 'z' && event.shiftKey) || pressed_key === 'y';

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

		const [start_offset, end_offset] = this.read_target_offsets(event);

		if (event.inputType === 'insertParagraph') {
			this.insert_paragraph(start_offset, end_offset);

			return;
		}

		// the target range of a backspace is the character before the caret, so the caret is read
		// from the selection
		const selection_before_input = this.read_selection_from_dom(this.current_doc) ?? this.current_selection;

		const is_backspace_at_caret =
			event.inputType === 'deleteContentBackward' &&
			selection_before_input.anchor === selection_before_input.focus;

		if (is_backspace_at_caret && this.delete_backward_at_item_start(selection_before_input.focus)) {
			return;
		}

		const text_edit = this.build_text_edit_from_input_event(event, start_offset, end_offset);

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
		const dom_selection = this.read_selection_from_dom(this.current_doc) ?? this.current_selection;

		const selection_start = Math.min(dom_selection.anchor, dom_selection.focus);
		const selection_end   = Math.max(dom_selection.anchor, dom_selection.focus);

		if (selection_start === selection_end || event.clipboardData === null) {
			return;
		}

		event.preventDefault();

		// the plain text is the text as it reads, the fragment holds the blocks and marks
		event.clipboardData.setData('text/plain', this.current_doc.text.slice(selection_start, selection_end));
		event.clipboardData.setData(CLIPBOARD_MIME_TYPE, JSON.stringify(doc_slice(this.current_doc, selection_start, selection_end)));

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

		event.preventDefault();

		const pasted_text = text_normalize_line_endings(event.clipboardData.getData('text/plain'));
		const copied_doc  = this.read_doc_from_clipboard(event.clipboardData);

		// text from elsewhere is imported as plain text, and never changes the style of the block
		// it is pasted into
		const fragment = copied_doc ?? doc_from_plain_text(pasted_text);

		const dom_selection = this.read_selection_from_dom(this.current_doc) ?? this.current_selection;

		const pasted = doc_insert_fragment_with_caret(
			this.current_doc,
			Math.min(dom_selection.anchor, dom_selection.focus),
			Math.max(dom_selection.anchor, dom_selection.focus),
			fragment,
			copied_doc !== undefined,
		);

		this.apply_doc_change(pasted.doc, { anchor: pasted.caret, focus: pasted.caret });
	};

	private handle_composition_start = (): void => {
		this.is_composing = true;
	};

	private handle_composition_end = (): void => {
		this.is_composing = false;

		// input is not intercepted while composing, so the finished content of every block is read
		// back from the dom and put between the unchanged prefixes and separators
		const block_parts = doc_block_parts(this.current_doc);

		let composed_text = '';

		const composed_blocks = block_parts.map((block_part) => {
			const block_element = this.editor_area.querySelector(`[${ATTRIBUTE_BLOCK_INDEX}="${block_part.index}"]`);

			const content = block_element === null
				? this.current_doc.text.slice(block_part.content_start, block_part.content_end)
				: dom_read_block_content(block_element);

			const block_text =
				this.current_doc.text.slice(block_part.start, block_part.content_start) +
				content +
				this.current_doc.text.slice(block_part.content_end, block_part.end);

			composed_text += block_text;

			return run_create(block_text.length, [block_part.style]);
		});

		const composed_doc: Doc = {
			text:   composed_text,
			blocks: composed_blocks,
			marks:  this.current_doc.marks,
		};

		// diffs by common prefix and suffix, enough to turn a finished composition into one edit
		const text_edit        = text_find_edit_between(this.current_doc.text, composed_text);
		const selection_in_dom = this.read_selection_from_dom(composed_doc);

		this.apply_text_edit(text_edit, selection_in_dom ?? undefined);
	};

	private handle_selection_change = (): void => {
		if (this.is_composing) {
			return;
		}

		const selection_in_dom = this.read_selection_from_dom(this.current_doc);

		if (selection_in_dom === null) {
			return;
		}

		this.current_selection = selection_in_dom;
	};
}

export type {
	Doc,
	Run,
	Style,
	MarkSpan,
};

export {
	RichTextEditor,
	runs_split_at,
	runs_slice,
	runs_merge,
	marks_splice,
	marks_spans,
	block_prefix,
	block_separator,
	doc_create,
	doc_block_parts,
	doc_replace_range,
	doc_block_split,
	doc_block_set,
	doc_mark_add_range,
	doc_mark_remove_range,
	doc_mark_toggle_range,
	doc_mark_is_range_fully_marked,
	doc_mark_at,
	doc_slice,
	doc_insert_fragment,
	doc_from_plain_text,
	doc_normalize,
	doc_assert_invariants,
	render_doc_to_html,
};
