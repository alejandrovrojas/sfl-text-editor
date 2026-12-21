import { TestSuite } from './text-editor.suite.ts';
import type { Doc, Mark, Block } from './text-editor.ts';

const tests = new TestSuite();

(globalThis as any).HTMLElement ??= class {};

const {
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
} = await import('./text-editor.ts');

const P: Block = { type: 'paragraph' };
const H: Block = { type: 'heading', attributes: { level: 1 } };

function insert_at(doc: Doc, offset: number, extract: Doc): Doc {
	const inserted = doc_replace_range(doc, offset, offset, extract.text);

	return doc_normalize({
		text:   inserted.text,
		blocks: inserted.blocks,
		marks:  inserted.marks.concat(extract.marks.map((m) => ({ ...m, start: m.start + offset, end: m.end + offset }))),
	});
}

function new_doc(text: string, marks: Mark[] = [], blocks?: Block[]): Doc {
	return {
		text,
		blocks: blocks ?? text.split('\n').map(() => ({ type: 'paragraph' })),
		marks,
	};
}

function bold(start: number, end: number): Mark {
	return { type: 'bold', start, end };
}

tests.run('insert: text at the start, middle and end', () => {
	const doc = new_doc('abc');

	tests.assert_equal(doc_replace_range(doc, 0, 0, 'X').text, 'Xabc');
	tests.assert_equal(doc_replace_range(doc, 1, 1, 'X').text, 'aXbc');
	tests.assert_equal(doc_replace_range(doc, 3, 3, 'X').text, 'abcX');
});

tests.run('insert: out of range offsets are clamped', () => {
	const doc = new_doc('abc');

	tests.assert_equal(doc_replace_range(doc, 99, 99, 'X').text, 'abcX');
	tests.assert_equal(doc_replace_range(doc, -5, -5, 'X').text, 'Xabc');
});

tests.run('insert: replacing a range swaps the text', () => {
	tests.assert_equal(doc_replace_range(new_doc('hello world'), 6, 11, 'there').text, 'hello there');
});

tests.run('insert: reversed range is treated like a forward range', () => {
	tests.assert_equal(doc_replace_range(new_doc('hello world'), 11, 6, 'x').text, 'hello x');
});

tests.run('insert: result keeps invariants', () => {
	const doc = doc_replace_range(new_doc('one\ntwo', [bold(0, 3), bold(4, 7)]), 2, 5, 'A\nB\nC');

	doc_assert_invariants(doc);
});

tests.run('marks: text inserted before a mark shifts it', () => {
	const doc = doc_replace_range(new_doc('hello world', [bold(6, 11)]), 0, 0, 'XX');

	tests.assert_deep_equal(doc.marks, [bold(8, 13)]);
});

tests.run('marks: text inserted after a mark leaves it alone', () => {
	const doc = doc_replace_range(new_doc('hello world', [bold(0, 5)]), 8, 8, 'XX');

	tests.assert_deep_equal(doc.marks, [bold(0, 5)]);
});

tests.run('marks: text inserted strictly inside a mark grows it', () => {
	const doc = doc_replace_range(new_doc('hello', [bold(0, 5)]), 2, 2, 'XX');

	tests.assert_deep_equal(doc.marks, [bold(0, 7)]);
});

tests.run('marks: typing at the start edge does not extend the mark', () => {
	const doc = doc_replace_range(new_doc('hello', [bold(0, 5)]), 0, 0, 'X');

	tests.assert_deep_equal(doc.marks, [bold(1, 6)]);
});

tests.run('marks: typing at the end edge does not extend the mark', () => {
	const doc = doc_replace_range(new_doc('hello', [bold(0, 5)]), 5, 5, 'X');

	tests.assert_deep_equal(doc.marks, [bold(0, 5)]);
});

tests.run('marks: deleting part of a mark shrinks it', () => {
	const doc = doc_replace_range(new_doc('hello world', [bold(0, 11)]), 3, 8, '');

	tests.assert_equal(doc.text, 'helrld');
	tests.assert_deep_equal(doc.marks, [bold(0, 6)]);
});

tests.run('marks: deleting a whole mark removes it', () => {
	const doc = doc_replace_range(new_doc('hello world', [bold(6, 11)]), 5, 11, '');

	tests.assert_equal(doc.text, 'hello');
	tests.assert_deep_equal(doc.marks, []);
});

tests.run('marks: deleting across a mark start trims its front', () => {
	const doc = doc_replace_range(new_doc('hello world', [bold(6, 11)]), 4, 8, '');

	tests.assert_equal(doc.text, 'hellrld');
	tests.assert_deep_equal(doc.marks, [bold(4, 7)]);
});

tests.run('marks: replacing the whole marked range drops the mark', () => {
	const doc = doc_replace_range(new_doc('hello', [bold(0, 5)]), 0, 5, 'bye');

	tests.assert_equal(doc.text, 'bye');
	tests.assert_deep_equal(doc.marks, []);
});

tests.run('marks: a newline inserted inside a mark splits it in two', () => {
	const doc = doc_replace_range(new_doc('hello', [bold(0, 5)]), 2, 2, '\n');

	tests.assert_equal(doc.text, 'he\nllo');
	tests.assert_deep_equal(doc.marks, [bold(0, 2), bold(3, 6)]);
	doc_assert_invariants(doc);
});

tests.run('marks: marks on later lines shift when an earlier line grows', () => {
	const doc = doc_replace_range(new_doc('ab\ncd', [bold(3, 5)]), 1, 1, 'XYZ');

	tests.assert_equal(doc.text, 'aXYZb\ncd');
	tests.assert_deep_equal(doc.marks, [bold(6, 8)]);
});

tests.run('marks: add_mark across lines is split per line', () => {
	const doc = doc_mark_add_range(new_doc('ab\ncd\nef'), 'bold', 1, 7);

	tests.assert_deep_equal(doc.marks, [bold(1, 2), bold(3, 5), bold(6, 7)]);
});

tests.run('marks: touching marks of the same type merge', () => {
	const doc = doc_mark_add_range(new_doc('abcdef', [bold(0, 3)]), 'bold', 3, 6);

	tests.assert_deep_equal(doc.marks, [bold(0, 6)]);
});

tests.run('marks: overlapping marks of the same type merge', () => {
	const doc = doc_mark_add_range(new_doc('abcdef', [bold(0, 4)]), 'bold', 2, 6);

	tests.assert_deep_equal(doc.marks, [bold(0, 6)]);
});

tests.run('marks: links with different hrefs do not merge', () => {
	const doc = new_doc('abcdef', [
		{ type: 'link', start: 0, end: 3, attributes: { href: 'a' } },
		{ type: 'link', start: 3, end: 6, attributes: { href: 'b' } },
	]);

	tests.assert_equal(doc_normalize(doc).marks.length, 2);
});

tests.run('marks: remove_mark in the middle splits the mark', () => {
	const doc = doc_mark_remove_range(new_doc('abcdef', [bold(0, 6)]), 'bold', 2, 4);

	tests.assert_deep_equal(doc.marks, [bold(0, 2), bold(4, 6)]);
});

tests.run('marks: remove_mark only touches its own type', () => {
	const doc = new_doc('abcdef', [bold(0, 6), { type: 'italic', start: 0, end: 6 }]);

	tests.assert_deep_equal(doc_mark_remove_range(doc, 'bold', 0, 6).marks, [{ type: 'italic', start: 0, end: 6 }]);
});

tests.run('marks: toggle adds when partially marked, removes when fully marked', () => {
	const partial = new_doc('abcdef', [bold(0, 3)]);

	tests.assert(!doc_mark_is_range_fully_marked(partial, 'bold', 0, 6));
	tests.assert_deep_equal(doc_mark_toggle_range(partial, 'bold', 0, 6).marks, [bold(0, 6)]);

	const full = new_doc('abcdef', [bold(0, 6)]);

	tests.assert(doc_mark_is_range_fully_marked(full, 'bold', 1, 5));
	tests.assert_deep_equal(doc_mark_toggle_range(full, 'bold', 0, 6).marks, []);
});

tests.run('marks: normalize sorts and drops empty marks', () => {
	const doc = doc_normalize(new_doc('abcdef', [bold(4, 6), bold(2, 2), bold(0, 1)]));

	tests.assert_deep_equal(doc.marks, [bold(0, 1), bold(4, 6)]);
});

tests.run('marks: normalize cuts marks at newlines and clamps to the text', () => {
	const doc = doc_normalize(new_doc('ab\ncd', [bold(1, 99)]));

	tests.assert_deep_equal(doc.marks, [bold(1, 2), bold(3, 5)]);
});

tests.run('blocks: enter in the middle of a heading keeps the type on both lines', () => {
	const doc = doc_replace_range(new_doc('Title', [], [H]), 2, 2, '\n');

	tests.assert_equal(doc.text, 'Ti\ntle');
	tests.assert_deep_equal(doc.blocks, [H, H]);
});

tests.run('blocks: enter at the end of a heading starts a paragraph', () => {
	const doc = doc_replace_range(new_doc('Title', [], [H]), 5, 5, '\n');

	tests.assert_deep_equal(doc.blocks, [H, P]);
});

tests.run('blocks: enter at the start of a heading pushes it down', () => {
	const doc = doc_replace_range(new_doc('Title', [], [H]), 0, 0, '\n');

	tests.assert_equal(doc.text, '\nTitle');
	tests.assert_deep_equal(doc.blocks, [P, H]);
});

tests.run('blocks: deleting a newline removes the block of the following line', () => {
	const doc = doc_replace_range(new_doc('one\ntwo', [], [H, P]), 3, 4, '');

	tests.assert_equal(doc.text, 'onetwo');
	tests.assert_deep_equal(doc.blocks, [H]);
});

tests.run('blocks: deleting across several lines keeps the first block', () => {
	const doc = doc_replace_range(new_doc('a\nb\nc\nd', [], [H, P, P, P]), 1, 5, '');

	tests.assert_equal(doc.text, 'a\nd');
	tests.assert_equal(doc.blocks.length, 2);
	tests.assert_deep_equal(doc.blocks[0], H);
});

tests.run('blocks: inserting multiple lines adds one block per newline', () => {
	const doc = doc_replace_range(new_doc('ab', [], [H]), 1, 1, 'x\ny\nz');

	tests.assert_equal(doc.text, 'ax\ny\nzb');
	tests.assert_equal(doc.blocks.length, 3);
});

tests.run('blocks: set_block replaces a single block without touching text or marks', () => {
	const doc = new_doc('a\nb', [bold(0, 1)]);
	const changed = doc_block_set(doc, 1, H);

	tests.assert_deep_equal(changed.blocks, [P, H]);
	tests.assert_equal(changed.text, doc.text);
	tests.assert_deep_equal(changed.marks, doc.marks);
});

tests.run('blocks: set_block with an invalid index throws', () => {
	let threw = false;

	try {
		doc_block_set(new_doc('a'), 5, H);
	} catch (_) {
		threw = true;
	}

	tests.assert(threw);
});

tests.run('blocks: empty doc has one paragraph and no marks', () => {
	const doc = doc_create();

	tests.assert_equal(doc.text, '');
	tests.assert_deep_equal(doc.blocks, [P]);
	tests.assert_deep_equal(doc.marks, []);
});

tests.run('blocks: invariants reject a block count that does not match the lines', () => {
	let threw = false;

	try {
		doc_assert_invariants({ text: 'a\nb', blocks: [P], marks: [] });
	} catch (_) {
		threw = true;
	}

	tests.assert(threw);
});

tests.run('history: edits do not mutate the previous doc', () => {
	const before = new_doc('hello world', [bold(0, 5)], [H]);
	const snapshot = JSON.stringify(before);

	doc_replace_range(before, 2, 2, 'XX');
	doc_mark_add_range(before, 'italic', 0, 3);
	doc_mark_remove_range(before, 'bold', 0, 5);
	doc_block_set(before, 0, P);

	tests.assert_equal(JSON.stringify(before), snapshot);
});

tests.run('history: undo by restoring snapshots gives back the exact docs', () => {
	const past: Doc[] = [];
	let current = new_doc('hello', [bold(0, 5)]);

	past.push(current);
	current = doc_replace_range(current, 2, 2, 'XX');
	past.push(current);
	current = doc_mark_add_range(current, 'italic', 0, 2);

	const undone_once = past.pop()!;
	tests.assert_equal(undone_once.text, 'heXXllo');
	tests.assert_deep_equal(undone_once.marks, [bold(0, 7)]);

	const undone_twice = past.pop()!;
	tests.assert_equal(undone_twice.text, 'hello');
	tests.assert_deep_equal(undone_twice.marks, [bold(0, 5)]);
});

tests.run('paste: plain extract into the middle of a mark keeps the mark whole', () => {
	const doc = insert_at(new_doc('hello', [bold(0, 5)]), 2, new_doc('XX'));

	tests.assert_equal(doc.text, 'heXXllo');
	tests.assert_deep_equal(doc.marks, [bold(0, 7)]);
});

tests.run('paste: marked extract into an unmarked line carries its marks over', () => {
	const doc = insert_at(new_doc('abcd'), 2, new_doc('XYZ', [bold(1, 3)]));

	tests.assert_equal(doc.text, 'abXYZcd');
	tests.assert_deep_equal(doc.marks, [bold(3, 5)]);
});

tests.run('paste: marked extract inside a bold mark merges with it', () => {
	const doc = insert_at(new_doc('hello', [bold(0, 5)]), 2, new_doc('XYZ', [bold(0, 3)]));

	tests.assert_deep_equal(doc.marks, [bold(0, 8)]);
});

tests.run('paste: marked extract adjacent to an existing mark merges', () => {
	const doc = insert_at(new_doc('ab', [bold(0, 2)]), 2, new_doc('cd', [bold(0, 2)]));

	tests.assert_equal(doc.text, 'abcd');
	tests.assert_deep_equal(doc.marks, [bold(0, 4)]);
});

tests.run('paste: multi-line extract in the middle of a marked line splits the mark', () => {
	const doc = insert_at(new_doc('hello', [bold(0, 5)]), 2, new_doc('x\ny'));

	tests.assert_equal(doc.text, 'hex\nyllo');
	tests.assert_equal(doc.blocks.length, 2);
	tests.assert_deep_equal(doc.marks, [bold(0, 3), bold(4, 8)]);
	doc_assert_invariants(doc);
});

tests.run('paste: extract shifts marks on later lines', () => {
	const doc = insert_at(new_doc('ab\ncd', [bold(3, 5)]), 1, new_doc('XYZ', [bold(0, 3)]));

	tests.assert_equal(doc.text, 'aXYZb\ncd');
	tests.assert_deep_equal(doc.marks, [bold(1, 4), bold(6, 8)]);
});

function throws(fn: () => void): boolean {
	try {
		fn();
	} catch (_) {
		return true;
	}

	return false;
}

tests.run('I0: a valid doc passes, one block per line', () => {
	tests.assert(!throws(() => doc_assert_invariants(new_doc('a\nb\nc'))));
	tests.assert(!throws(() => doc_assert_invariants(doc_create())));
});

tests.run('I0: too many blocks is rejected', () => {
	tests.assert(throws(() => doc_assert_invariants({ text: 'a', blocks: [P, P], marks: [] })));
});

tests.run('I1: a valid mark passes', () => {
	tests.assert(!throws(() => doc_assert_invariants(new_doc('abc', [bold(0, 3)]))));
});

tests.run('I1: non-integer offsets are rejected', () => {
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(0.5, 2)]))));
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(0, 2.5)]))));
});

tests.run('I1: negative start is rejected', () => {
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(-1, 2)]))));
});

tests.run('I1: end past the text is rejected', () => {
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(0, 4)]))));
});

tests.run('I1: empty and inverted marks are rejected', () => {
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(1, 1)]))));
	tests.assert(throws(() => doc_assert_invariants(new_doc('abc', [bold(2, 1)]))));
});

tests.run('I1: a mark spanning a newline is rejected', () => {
	tests.assert(throws(() => doc_assert_invariants(new_doc('ab\ncd', [bold(1, 4)]))));
});

tests.run('render: text is escaped and marks are wrapped', () => {
	const html = render_doc_to_html(new_doc('a<b', [bold(0, 1)]));

	tests.assert(html.includes('&lt;'), 'text must be escaped');
	tests.assert(html.includes('<strong>') || html.includes('<b>'), 'bold must be wrapped');
});

tests.print_results();
