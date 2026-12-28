import { TestSuite } from './text-editor.suite.ts';
import type { Doc, Run, Style } from './text-editor.ts';

const tests = new TestSuite();

(globalThis as any).HTMLElement ??= class {};

const {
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
} = await import('./text-editor.ts');

const P: Style = { type: 'plain' };
const H: Style = { type: 'heading' };
const L: Style = { type: 'item_bullet' };
const N: Style = { type: 'item_number' };
const T: Style = { type: 'item_todo' };

const BOLD:   Style = { type: 'bold' };
const ITALIC: Style = { type: 'italic' };

function link(href: string): Style {
	return { type: 'link', href: href };
}

// a doc from [style, content] pairs, with the prefixes and separators the styles say
function blocks_doc(...entries: [Style, string][]): Doc {
	let text = '';

	const blocks: Run[] = entries.map(([style, content], index) => {
		const block_text = block_prefix(style) + content + block_separator(style, entries[index + 1]?.[0]);

		text += block_text;

		return [block_text.length, style];
	});

	return checked({
		text:   text,
		blocks: blocks,
		marks:  text.length > 0 ? [[text.length]] : [],
	});
}

function text_doc(text: string): Doc {
	return blocks_doc([P, text]);
}

function with_marks(doc: Doc, ...ranges: [number, number, Style][]): Doc {
	return ranges.reduce((marked_doc, [start, end, style]) => {
		return doc_mark_add_range(marked_doc, start, end, style);
	}, doc);
}

// marks as [type, start, end] spans, the readable form for assertions
function spans(doc: Doc): [string, number, number][] {
	return marks_spans(doc.marks, 0, doc.text.length).map((span) => {
		return [span.style.type, span.start, span.end] as [string, number, number];
	});
}

function types(doc: Doc): string[] {
	return doc.blocks.map((run) => {
		return (run[1] as Style).type;
	});
}

function checked(doc: Doc): Doc {
	doc_assert_invariants(doc);

	return doc;
}

function throws(fn: () => unknown): boolean {
	try {
		fn();

		return false;
	} catch {
		return true;
	}
}

// the doc from the EXAMPLE section of spec.txt, written out by hand
const SPEC_EXAMPLE: Doc = {
	text: 'Title\n\nSome text\nwrapped.\n\n- Item a\n\t- Item b\n- Item c\n\n# One\n# Two\n\n[ ] Foo\n[x] Bar',
	blocks: [
		[7,  { type: 'heading' }],
		[20, { type: 'plain' }],
		[9,  { type: 'item_bullet' }],
		[10, { type: 'item_bullet', level: 1 }],
		[10, { type: 'item_bullet' }],
		[6,  { type: 'item_number' }],
		[7,  { type: 'item_number' }],
		[8,  { type: 'item_todo' }],
		[7,  { type: 'item_todo', checked: true }],
	],
	marks: [
		[17],
		[7, { type: 'bold' }],
		[5],
		[4, { type: 'bold' }, { type: 'link', href: 'https://example.com' }],
		[2, { type: 'link', href: 'https://example.com' }],
		[49],
	],
};

// runs

tests.run('runs: split_at cuts a run in two and leaves boundaries alone', () => {
	const runs: Run[] = [[3], [4, BOLD]];

	tests.assert_deep_equal(runs_split_at(runs, 5), [[3], [2, BOLD], [2, BOLD]]);
	tests.assert_deep_equal(runs_split_at(runs, 3), runs);
	tests.assert_deep_equal(runs_split_at(runs, 0), runs);
});

tests.run('runs: slice takes the runs of a range', () => {
	tests.assert_deep_equal(runs_slice([[3], [4, BOLD], [2]], 2, 6), [[1], [3, BOLD]]);
	tests.assert_deep_equal(runs_slice([[3], [4, BOLD]], 2, 2), []);
});

tests.run('runs: merge drops empty runs and joins equal neighbors', () => {
	tests.assert_deep_equal(runs_merge([[2], [0, BOLD], [3], [1, BOLD], [2, { type: 'bold' }]]), [[5], [3, BOLD]]);
});

tests.run('runs: splice shrinks runs by a deletion and drops emptied ones', () => {
	tests.assert_deep_equal(marks_splice([[2], [3, BOLD], [2]], 1, 6, 0), [[1], [1]]);
});

tests.run('runs: splice inside a run inherits all of its styles', () => {
	tests.assert_deep_equal(runs_merge(marks_splice([[2], [4, BOLD]], 4, 4, 2)), [[2], [6, BOLD]]);
});

tests.run('runs: splice at an edge only keeps the styles both sides share', () => {
	const runs: Run[] = [[2, BOLD, ITALIC], [2, BOLD]];

	tests.assert_deep_equal(marks_splice(runs, 2, 2, 1), [[2, BOLD, ITALIC], [1, BOLD], [2, BOLD]]);
	tests.assert_deep_equal(marks_splice(runs, 4, 4, 1), [[2, BOLD, ITALIC], [2, BOLD], [1]]);
	tests.assert_deep_equal(marks_splice(runs, 0, 0, 1), [[1], [2, BOLD, ITALIC], [2, BOLD]]);
});

tests.run('runs: a link split by bold runs is one span', () => {
	const runs: Run[] = [[1], [2, BOLD, link('a')], [3, link('a')], [1]];

	tests.assert_deep_equal(
		marks_spans(runs, 0, 7).map((span) => [span.style.type, span.start, span.end]),
		[['bold', 1, 3], ['link', 1, 6]],
	);
});

// insert

tests.run('insert: text at the start, middle and end', () => {
	const doc = text_doc('abc');

	tests.assert_equal(doc_replace_range(doc, 0, 0, 'X').text, 'Xabc');
	tests.assert_equal(doc_replace_range(doc, 1, 1, 'X').text, 'aXbc');
	tests.assert_equal(doc_replace_range(doc, 3, 3, 'X').text, 'abcX');
});

tests.run('insert: out of range offsets are clamped', () => {
	const doc = text_doc('abc');

	tests.assert_equal(doc_replace_range(doc, 99, 99, 'X').text, 'abcX');
	tests.assert_equal(doc_replace_range(doc, -5, -5, 'X').text, 'Xabc');
});

tests.run('insert: replacing a range swaps the text', () => {
	tests.assert_equal(doc_replace_range(text_doc('hello world'), 6, 11, 'there').text, 'hello there');
});

tests.run('insert: reversed range is treated like a forward range', () => {
	tests.assert_equal(doc_replace_range(text_doc('hello world'), 11, 6, 'x').text, 'hello x');
});

tests.run('insert: an empty doc takes text', () => {
	const doc = checked(doc_replace_range(doc_create(), 0, 0, 'hi'));

	tests.assert_deep_equal(doc, { text: 'hi', blocks: [[2, P]], marks: [[2]] });
});

tests.run('insert: an inserted newline is a soft break, not a block', () => {
	const doc = checked(doc_replace_range(text_doc('ab'), 1, 1, '\n\n'));

	tests.assert_equal(doc.text, 'a\n\nb');
	tests.assert_deep_equal(doc.blocks, [[4, P]]);
});

tests.run('insert: text is spliced exactly at content positions (I5)', () => {
	const doc = blocks_doc([P, 'one'], [L, 'two']);
	const edited = checked(doc_replace_range(doc, 1, 2, 'XY'));

	tests.assert_equal(edited.text, doc.text.slice(0, 1) + 'XY' + doc.text.slice(2));
});

tests.run('insert: a caret inside a prefix moves to the content start', () => {
	const doc = checked(doc_replace_range(blocks_doc([P, 'a'], [L, 'b']), 4, 4, 'X'));

	tests.assert_equal(doc.text, 'a\n\n- Xb');
});

// marks

tests.run('marks: text inserted before a mark shifts it', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello world'), [6, 11, BOLD]), 0, 0, 'XX');

	tests.assert_deep_equal(spans(doc), [['bold', 8, 13]]);
});

tests.run('marks: text inserted after a mark leaves it alone', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello world'), [0, 5, BOLD]), 8, 8, 'XX');

	tests.assert_deep_equal(spans(doc), [['bold', 0, 5]]);
});

tests.run('marks: text inserted strictly inside a mark grows it', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello'), [0, 5, BOLD]), 2, 2, 'XX');

	tests.assert_deep_equal(doc.marks, [[7, BOLD]]);
});

tests.run('marks: typing at the start edge does not extend the mark', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello'), [0, 5, BOLD]), 0, 0, 'X');

	tests.assert_deep_equal(doc.marks, [[1], [5, BOLD]]);
});

tests.run('marks: typing at the end edge does not extend the mark', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello'), [0, 5, BOLD]), 5, 5, 'X');

	tests.assert_deep_equal(doc.marks, [[5, BOLD], [1]]);
});

tests.run('marks: typing between two marks keeps only what they share', () => {
	const doc = with_marks(text_doc('abcd'), [0, 4, BOLD], [0, 2, ITALIC]);

	tests.assert_deep_equal(spans(doc_replace_range(doc, 2, 2, 'X')), [['bold', 0, 5], ['italic', 0, 2]]);
});

tests.run('marks: deleting part of a mark shrinks it', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello world'), [0, 11, BOLD]), 3, 8, '');

	tests.assert_equal(doc.text, 'helrld');
	tests.assert_deep_equal(doc.marks, [[6, BOLD]]);
});

tests.run('marks: deleting a whole mark removes it', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello world'), [6, 11, BOLD]), 5, 11, '');

	tests.assert_equal(doc.text, 'hello');
	tests.assert_deep_equal(doc.marks, [[5]]);
});

tests.run('marks: deleting across a mark start trims its front', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello world'), [6, 11, BOLD]), 4, 8, '');

	tests.assert_equal(doc.text, 'hellrld');
	tests.assert_deep_equal(spans(doc), [['bold', 4, 7]]);
});

tests.run('marks: replacing the whole marked range drops the mark', () => {
	const doc = doc_replace_range(with_marks(text_doc('hello'), [0, 5, BOLD]), 0, 5, 'bye');

	tests.assert_equal(doc.text, 'bye');
	tests.assert_deep_equal(spans(doc), []);
});

tests.run('marks: a soft break typed inside a mark stays inside it', () => {
	const doc = checked(doc_replace_range(with_marks(text_doc('hello'), [0, 5, BOLD]), 2, 2, '\n'));

	tests.assert_equal(doc.text, 'he\nllo');
	tests.assert_deep_equal(doc.marks, [[6, BOLD]]);
});

tests.run('marks: marks in later blocks shift when an earlier block grows', () => {
	const doc = with_marks(blocks_doc([P, 'ab'], [P, 'cd']), [4, 6, BOLD]);

	tests.assert_deep_equal(spans(doc_replace_range(doc, 1, 1, 'XYZ')), [['bold', 7, 9]]);
});

tests.run('marks: add_mark across blocks leaves the separator unmarked', () => {
	const doc = checked(with_marks(blocks_doc([P, 'ab'], [L, 'cd']), [1, 8, BOLD]));

	tests.assert_equal(doc.text, 'ab\n\n- cd');
	tests.assert_deep_equal(spans(doc), [['bold', 1, 2], ['bold', 6, 8]]);
});

tests.run('marks: touching marks of the same type merge', () => {
	const doc = with_marks(text_doc('abcdef'), [0, 3, BOLD], [3, 6, BOLD]);

	tests.assert_deep_equal(doc.marks, [[6, BOLD]]);
});

tests.run('marks: overlapping marks of the same type merge', () => {
	const doc = with_marks(text_doc('abcdef'), [0, 4, BOLD], [2, 6, BOLD]);

	tests.assert_deep_equal(doc.marks, [[6, BOLD]]);
});

tests.run('marks: links with different hrefs stay separate', () => {
	const doc = with_marks(text_doc('abcdef'), [0, 3, link('a')], [3, 6, link('b')]);

	tests.assert_deep_equal(spans(doc), [['link', 0, 3], ['link', 3, 6]]);
});

tests.run('marks: a later link over an earlier one replaces it there', () => {
	const doc = with_marks(text_doc('abcdef'), [0, 6, link('a')], [2, 4, link('b')]);

	tests.assert_deep_equal(doc.marks, [[2, link('a')], [2, link('b')], [2, link('a')]]);
});

tests.run('marks: different types overlap freely', () => {
	const doc = with_marks(text_doc('abcdef'), [0, 4, BOLD], [2, 6, ITALIC]);

	tests.assert_deep_equal(doc.marks, [[2, BOLD], [2, BOLD, ITALIC], [2, ITALIC]]);
});

tests.run('marks: remove_mark in the middle splits the mark', () => {
	const doc = doc_mark_remove_range(with_marks(text_doc('abcdef'), [0, 6, BOLD]), 2, 4, 'bold');

	tests.assert_deep_equal(spans(doc), [['bold', 0, 2], ['bold', 4, 6]]);
});

tests.run('marks: remove_mark only touches its own type', () => {
	const doc = doc_mark_remove_range(with_marks(text_doc('abcdef'), [0, 6, BOLD], [0, 6, ITALIC]), 0, 6, 'bold');

	tests.assert_deep_equal(doc.marks, [[6, ITALIC]]);
});

tests.run('marks: toggle adds when partially marked, removes when fully marked', () => {
	const partially_marked = with_marks(text_doc('abcdef'), [0, 3, BOLD]);
	const toggled_on       = doc_mark_toggle_range(partially_marked, 0, 6, BOLD);
	const toggled_off      = doc_mark_toggle_range(toggled_on, 0, 6, BOLD);

	tests.assert_deep_equal(toggled_on.marks, [[6, BOLD]]);
	tests.assert_deep_equal(toggled_off.marks, [[6]]);
});

tests.run('marks: fully marked ignores prefixes and separators', () => {
	const doc = with_marks(blocks_doc([P, 'ab'], [L, 'cd']), [0, 8, BOLD]);

	tests.assert(doc_mark_is_range_fully_marked(doc, 0, 8, 'bold'));
	tests.assert(!doc_mark_is_range_fully_marked(doc, 2, 6, 'bold'), 'a range of structure only has no content to mark');
});

tests.run('marks: mark_at finds the whole link across runs', () => {
	const doc = with_marks(text_doc('abcdefg'), [1, 6, link('a')], [2, 4, BOLD]);

	tests.assert_deep_equal(doc_mark_at(doc, 4, 'link'), { style: link('a'), start: 1, end: 6 });
	tests.assert_deep_equal(doc_mark_at(doc, 6, 'link'), { style: link('a'), start: 1, end: 6 });
	tests.assert_null(doc_mark_at(doc, 0, 'link'));
	tests.assert_null(doc_mark_at(doc, 6, 'bold'));
});

tests.run('marks: normalize sorts styles, keeps the later of a type and merges', () => {
	const doc = doc_normalize({
		text:   'abcdef',
		blocks: [[6, P]],
		marks:  [[2, ITALIC, BOLD], [0, BOLD], [1, BOLD, ITALIC], [3, link('a'), link('b')]],
	});

	tests.assert_deep_equal(doc.marks, [[3, BOLD, ITALIC], [3, link('b')]]);
});

tests.run('marks: normalize removes styles from prefixes and separators', () => {
	const doc = blocks_doc([P, 'ab'], [L, 'cd']);

	const normalized = checked(doc_normalize({ text: doc.text, blocks: doc.blocks, marks: [[8, BOLD]] }));

	tests.assert_deep_equal(normalized.marks, [[2, BOLD], [4], [2, BOLD]]);
});

tests.run('marks: normalize is idempotent (I4)', () => {
	for (const doc of [SPEC_EXAMPLE, with_marks(blocks_doc([P, 'ab'], [L, 'cd']), [0, 8, BOLD]), doc_create()]) {
		tests.assert_deep_equal(doc_normalize(doc_normalize(doc)), doc_normalize(doc));
	}
});

// blocks

tests.run('blocks: separators are a blank line, or a newline between items of one type', () => {
	tests.assert_equal(block_separator(P, P), '\n\n');
	tests.assert_equal(block_separator(L, L), '\n');
	tests.assert_equal(block_separator(L, N), '\n\n');
	tests.assert_equal(block_separator(L, P), '\n\n');
	tests.assert_equal(block_separator(H, undefined), '');
});

tests.run('blocks: prefixes are the item marker after one tab per level', () => {
	tests.assert_equal(block_prefix(P), '');
	tests.assert_equal(block_prefix(H), '');
	tests.assert_equal(block_prefix(L), '- ');
	tests.assert_equal(block_prefix({ type: 'item_number', level: 2 }), '\t\t# ');
	tests.assert_equal(block_prefix(T), '[ ] ');
	tests.assert_equal(block_prefix({ type: 'item_todo', checked: true }), '[x] ');
});

tests.run('blocks: parts split each run into prefix, content and separator', () => {
	const doc = blocks_doc([P, 'ab'], [L, 'cd'], [L, 'ef']);

	tests.assert_equal(doc.text, 'ab\n\n- cd\n- ef');
	tests.assert_deep_equal(
		doc_block_parts(doc).map((part) => [part.start, part.content_start, part.content_end, part.end]),
		[[0, 0, 2, 4], [4, 6, 8, 9], [9, 11, 13, 13]],
	);
});

tests.run('blocks: empty doc has one plain block and no marks', () => {
	tests.assert_deep_equal(checked(doc_create()), { text: '', blocks: [[0, P]], marks: [] });
});

tests.run('blocks: split in the middle of a heading keeps the style on both parts', () => {
	const doc = checked(doc_block_split(blocks_doc([H, 'Hello']), 2));

	tests.assert_equal(doc.text, 'He\n\nllo');
	tests.assert_deep_equal(doc.blocks, [[4, H], [3, H]]);
});

tests.run('blocks: split takes the style given for the right part', () => {
	const doc = checked(doc_block_split(blocks_doc([H, 'Hello']), 5, P));

	tests.assert_equal(doc.text, 'Hello\n\n');
	tests.assert_deep_equal(doc.blocks, [[7, H], [0, P]]);
});

tests.run('blocks: split inside an item inserts a newline and a marker', () => {
	const doc = checked(doc_block_split(blocks_doc([L, 'onetwo'], [P, 'end']), 5));

	tests.assert_equal(doc.text, '- one\n- two\n\nend');
	tests.assert_deep_equal(types(doc), ['item_bullet', 'item_bullet', 'plain']);
});

tests.run('blocks: split moves marks after the split along', () => {
	const doc = checked(doc_block_split(with_marks(blocks_doc([L, 'abcd']), [2, 6, BOLD]), 4));

	tests.assert_equal(doc.text, '- ab\n- cd');
	tests.assert_deep_equal(spans(doc), [['bold', 2, 4], ['bold', 7, 9]]);
});

tests.run('blocks: backspace at a content start joins, the first block keeps its style', () => {
	const doc = blocks_doc([H, 'Title'], [P, 'body']);

	const joined = checked(doc_replace_range(doc, 6, 7, ''));

	tests.assert_equal(joined.text, 'Titlebody');
	tests.assert_deep_equal(joined.blocks, [[9, H]]);
});

tests.run('blocks: joining with an item removes its prefix too', () => {
	const doc = blocks_doc([P, 'ab'], [L, 'cd']);

	tests.assert_equal(checked(doc_replace_range(doc, 5, 6, '')).text, 'abcd');
	tests.assert_equal(checked(doc_replace_range(doc, 2, 3, '')).text, 'abcd');
});

tests.run('blocks: a join rewrites the separator for the new neighbor', () => {
	const doc = blocks_doc([P, 'x'], [L, 'a'], [L, 'b']);

	const joined = checked(doc_replace_range(doc, 0, 6, ''));

	tests.assert_equal(joined.text, '\n\n- b');
	tests.assert_deep_equal(types(joined), ['plain', 'item_bullet']);
});

tests.run('blocks: deleting across several blocks keeps the first block', () => {
	const doc = blocks_doc([H, 'one'], [P, 'two'], [L, 'three']);

	const joined = checked(doc_replace_range(doc, 1, doc.text.length - 1, ''));

	tests.assert_equal(joined.text, 'oe');
	tests.assert_deep_equal(joined.blocks, [[2, H]]);
});

tests.run('blocks: the prefix of the first block can not be deleted by a text edit', () => {
	const doc = blocks_doc([L, 'a']);

	tests.assert_deep_equal(doc_replace_range(doc, 0, 1, ''), doc);
});

tests.run('blocks: set_block rewrites the prefix and both separators', () => {
	const doc = blocks_doc([L, 'a'], [P, 'b'], [L, 'c']);

	const changed = checked(doc_block_set(doc, 1, L));

	tests.assert_equal(doc.text, '- a\n\nb\n\n- c');
	tests.assert_equal(changed.text, '- a\n- b\n- c');
});

tests.run('blocks: set_block moves marks with their text', () => {
	const doc = with_marks(blocks_doc([P, 'a'], [P, 'bc']), [3, 5, BOLD]);

	const changed = checked(doc_block_set(doc, 1, { type: 'item_todo', level: 1 }));

	tests.assert_equal(changed.text, 'a\n\n\t[ ] bc');
	tests.assert_deep_equal(spans(changed), [['bold', 8, 10]]);
});

tests.run('blocks: set_block with an invalid index throws', () => {
	const doc = text_doc('a');

	tests.assert(throws(() => doc_block_set(doc, 1, P)));
	tests.assert(throws(() => doc_block_set(doc, -1, P)));
});

tests.run('blocks: edits do not mutate the previous doc', () => {
	const doc      = with_marks(blocks_doc([P, 'ab'], [L, 'cd']), [0, 2, BOLD]);
	const original = JSON.stringify(doc);

	doc_replace_range(doc, 1, 6, 'X');
	doc_block_split(doc, 1);
	doc_block_set(doc, 1, P);
	doc_mark_toggle_range(doc, 0, 8, ITALIC);
	doc_insert_fragment(doc, 1, 1, doc);

	tests.assert_equal(JSON.stringify(doc), original);
});

// slice and paste

tests.run('slice: a range across blocks keeps the styles and marks', () => {
	const doc = with_marks(blocks_doc([P, 'abc'], [L, 'def']), [1, 3, BOLD], [7, 8, ITALIC]);

	const fragment = checked(doc_slice(doc, 1, 9));

	tests.assert_equal(fragment.text, 'bc\n\n- de');
	tests.assert_deep_equal(fragment.blocks, [[4, P], [4, L]]);
	tests.assert_deep_equal(spans(fragment), [['bold', 0, 2], ['italic', 6, 7]]);
});

tests.run('paste: plain fragment inside a mark keeps the mark whole', () => {
	const doc = with_marks(text_doc('hello'), [0, 5, BOLD]);

	const pasted = checked(doc_insert_fragment(doc, 2, 2, text_doc('XY')));

	tests.assert_equal(pasted.text, 'heXYllo');
	tests.assert_deep_equal(pasted.marks, [[7, BOLD]]);
});

tests.run('paste: marked fragment into unmarked text carries its marks', () => {
	const fragment = with_marks(text_doc('XY'), [0, 1, ITALIC]);

	const pasted = checked(doc_insert_fragment(text_doc('ab'), 1, 1, fragment));

	tests.assert_deep_equal(pasted.marks, [[1], [1, ITALIC], [2]]);
});

tests.run('paste: marked fragment inside a bold mark merges with it', () => {
	const doc      = with_marks(text_doc('abcd'), [0, 4, BOLD]);
	const fragment = with_marks(text_doc('XY'), [0, 2, BOLD]);

	tests.assert_deep_equal(doc_insert_fragment(doc, 2, 2, fragment).marks, [[6, BOLD]]);
});

tests.run('paste: several blocks split the block, its tail goes to the last one', () => {
	const doc      = blocks_doc([H, 'Title']);
	const fragment = blocks_doc([P, 'one'], [L, 'two']);

	const pasted = checked(doc_insert_fragment(doc, 2, 2, fragment));

	tests.assert_equal(pasted.text, 'Tione\n\n- twotle');
	tests.assert_deep_equal(types(pasted), ['heading', 'item_bullet']);
});

tests.run('paste: the first block style is taken at the start of an empty block only', () => {
	const fragment = blocks_doc([L, 'item']);

	tests.assert_deep_equal(types(doc_insert_fragment(doc_create(), 0, 0, fragment)), ['item_bullet']);
	tests.assert_deep_equal(types(doc_insert_fragment(text_doc('ab'), 1, 1, fragment)), ['plain']);
});

tests.run('paste: a fragment replaces the selected range', () => {
	const pasted = checked(doc_insert_fragment(blocks_doc([P, 'abcd'], [P, 'efgh']), 2, 8, text_doc('X')));

	tests.assert_equal(pasted.text, 'abXgh');
});

// import

tests.run('import: blank lines separate paragraphs, lines continue them', () => {
	const doc = checked(doc_from_plain_text('one\ntwo\n\n\n\nthree'));

	tests.assert_equal(doc.text, 'one\ntwo\n\nthree');
	tests.assert_deep_equal(doc.blocks, [[9, P], [5, P]]);
});

tests.run('import: item prefixes start items with levels and checked todos', () => {
	const doc = checked(doc_from_plain_text('- a\n\t- b\n# c\n[x] d\nafter'));

	tests.assert_equal(doc.text, '- a\n\t- b\n\n# c\n\n[x] d\n\nafter');
	tests.assert_deep_equal(doc.blocks.map((run) => run[1]), [
		L,
		{ type: 'item_bullet', level: 1 },
		N,
		{ type: 'item_todo', checked: true },
		P,
	]);
});

tests.run('import: a mixed document imports, and its text imports to the same doc', () => {
	const text = [
		'Title',
		'',
		'Some text',
		'wrapped.',
		'',
		'- Item a',
		'\t- Item b',
		'- Item c',
		'',
		'',
		'# One',
		'\t\t# Two',
		'[ ] Foo',
		'[x] Bar',
	].join('\n');

	const doc = checked(doc_from_plain_text(text));

	tests.assert_deep_equal(types(doc), [
		'plain', 'plain', 'item_bullet', 'item_bullet', 'item_bullet', 'item_number', 'item_number', 'item_todo', 'item_todo',
	]);
	tests.assert_deep_equal(doc_from_plain_text(doc.text), doc);
});

tests.run('import: empty text is an empty doc', () => {
	tests.assert_deep_equal(doc_from_plain_text(''), doc_create());
});

// invariants

tests.run('I0-I3: the spec example is valid', () => {
	checked(SPEC_EXAMPLE);
});

tests.run('I0-I3: the spec example is what the operations build', () => {
	let doc = doc_from_plain_text(SPEC_EXAMPLE.text);

	doc = doc_block_set(doc, 0, H);
	doc = with_marks(doc, [17, 24, BOLD], [29, 35, link('https://example.com')], [29, 33, BOLD]);

	tests.assert_deep_equal(doc, SPEC_EXAMPLE);
});

tests.run('I0: block or mark lengths that do not sum to the text are rejected', () => {
	tests.assert(throws(() => doc_assert_invariants({ text: 'abc', blocks: [[2, P]], marks: [[3]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: 'abc', blocks: [[3, P]], marks: [[4]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: '', blocks: [[0, P]], marks: [[0]] })));
});

tests.run('I1: wrong prefixes and separators are rejected', () => {
	tests.assert(throws(() => doc_assert_invariants({ text: 'a\nb', blocks: [[2, P], [1, P]], marks: [[3]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: 'ab', blocks: [[2, L]], marks: [[2]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: 'a', blocks: [], marks: [[1]] })));
});

tests.run('I2: a marked separator is rejected', () => {
	tests.assert(throws(() => doc_assert_invariants({ text: 'a\n\nb', blocks: [[3, P], [1, P]], marks: [[4, BOLD]] })));
});

tests.run('I3: empty, unsorted and unmerged mark runs are rejected', () => {
	tests.assert(throws(() => doc_assert_invariants({ text: 'ab', blocks: [[2, P]], marks: [[0], [2]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: 'ab', blocks: [[2, P]], marks: [[2, ITALIC, BOLD]] })));
	tests.assert(throws(() => doc_assert_invariants({ text: 'ab', blocks: [[2, P]], marks: [[1, BOLD], [1, BOLD]] })));
});

// render

tests.run('render: text is escaped and marks are wrapped', () => {
	const html = render_doc_to_html(with_marks(text_doc('a<b'), [0, 1, BOLD]));

	tests.assert_equal(html, '<p data-i="0"><strong>a</strong>&lt;b</p>');
});

tests.run('render: a link split by bold is one element', () => {
	const html = render_doc_to_html(SPEC_EXAMPLE);

	tests.assert(html.includes('<a href="https://example.com"><strong>Item</strong> a</a>'));
});

tests.run('render: items group into lists and show their content only', () => {
	const html = render_doc_to_html(blocks_doc([L, 'a'], [L, 'b'], [P, 'c']));

	tests.assert_equal(
		html,
		'<ul><li data-i="0" style="--level: 0">a</li>' +
		'<li data-i="1" style="--level: 0">b</li></ul>' +
		'<p data-i="2">c</p>',
	);
});

tests.run('render: numbers count per level and restart after other blocks', () => {
	const doc = blocks_doc(
		[N, 'a'],
		[{ type: 'item_number', level: 1 }, 'b'],
		[{ type: 'item_number', level: 1 }, 'c'],
		[N, 'd'],
		[{ type: 'item_number', level: 1 }, 'e'],
		[P, 'x'],
		[N, 'f'],
	);

	const numbers = Array.from(render_doc_to_html(doc).matchAll(/value="(\d+)"/g), (match) => match[1]);

	tests.assert_deep_equal(numbers, ['1', '1', '2', '2', '1', '1']);
});

tests.run('render: todos carry their checked state', () => {
	const html = render_doc_to_html(blocks_doc([T, 'a'], [{ type: 'item_todo', checked: true }, 'b']));

	tests.assert_equal(
		html,
		'<ul><li data-i="0" data-type="todo" data-checked="false" style="--level: 0">a</li>' +
		'<li data-i="1" data-type="todo" data-checked="true" style="--level: 0">b</li></ul>',
	);
});

tests.run('render: headings, subheadings, soft breaks and empty blocks', () => {
	const html = render_doc_to_html(blocks_doc([H, 'a\nb'], [{ type: 'subheading' }, 's'], [P, ''], [P, 'c\n']));

	tests.assert_equal(
		html,
		'<h2 data-i="0">a<br data-br>b</h2><h3 data-i="1">s</h3><p data-i="2"><br></p><p data-i="3">c<br data-br><br></p>',
	);
});

tests.print_results();
