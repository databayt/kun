"""python3 .claude/skills/textbook/scripts/textbook_settle_test.py"""
import importlib.util, json, tempfile, unittest
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), Path(__file__).with_name(f'{name}.py'))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


settle, lint, crop, local = load('textbook-settle'), load('md-structure'), load('textbook-crop'), load('textbook-localread')


class Book(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.book = Path(self.tmp.name)
        for d in ('pages', 'pages-md', 'pages-md-audit', 'pages-md-verify', 'tables-audit', 'crops'):
            (self.book / d).mkdir()

    def page(self, n, text, blind=None):
        (self.book / 'pages' / f'{n}.webp').touch()
        (self.book / 'pages-md' / f'{n}.md').write_text(text, encoding='utf-8')
        if blind is not None:
            (self.book / 'pages-md-audit' / f'{n}.md').write_text(blind, encoding='utf-8')

    def verdict(self, n, **v):
        (self.book / 'pages-md-verify' / f'{n}.json').write_text(json.dumps({'page': n, **v}), encoding='utf-8')

    def composed(self):
        return lint.lint(self.book, 'pages-md', False)['suspects']['composedCaption']


class Captions(Book):
    def test_a_printed_number_in_any_wording_is_a_caption(self):
        for i, alt in enumerate(['شكل (٤) : التمرير والتصويب .', 'صورة رقم ( ٣ ) : أبطال ثورة ١٩٢٤م .', 'خريطة رقم (٢) الفتوحات العثمانية في أوربا',
                                 'الشكل ( ٢ – ١٨ ) الايرشير الأحمر', 'شكل (٢٩–جـ) : الضرب : يتشابه مع', 'Fig. 3 the heart of a frog'], 1):
            self.page(i, f'![{alt}](pages/{i}.webp)\n')
        self.assertEqual(self.composed(), [])

    def test_a_description_is_still_caught(self):
        self.page(1, '![صورة لرجل يقف أمام البيت الكبير](pages/1.webp)\n')
        self.page(2, '![صورة لرجل يقف أمام البيت الكبير](pages/2.webp)\n', blind='![شكل](pages/2.webp)\n')
        self.page(3, '![table of the 3 kings in a hall](pages/3.webp)\n')
        self.assertEqual(self.composed(), [1, 2, 3])

    def test_a_caption_the_blind_read_also_wrote_is_printed(self):
        self.page(1, '![الجنود في معركة كرري الشهيرة](pages/1.webp)\n', blind='![الجنود في معركة كررى الشهيرة](pages/1.webp)\n')
        self.assertEqual(self.composed(), [])


class Grid(Book):
    def test_a_grid_the_crop_reader_saw_is_a_grid(self):
        self.assertFalse(lint.grid_seen(self.book, 5, 1))
        (self.book / 'tables-audit' / '5.right.json').write_text('{"page": 5, "tables": [{"rightmostFirstCell": "x"}]}')
        self.assertTrue(lint.grid_seen(self.book, 5, 1))
        self.assertFalse(lint.grid_seen(self.book, 5, 2))


class Settled(Book):
    def test_a_page_looked_at_again_and_left_alone_is_settled(self):
        self.page(1, 'one'); self.verdict(1, changed=True, unresolved=0, unreadable=0)
        self.assertIn(1, settle.classify(self.book, {'stillSuspect': [1]})[0])
        settle.snapshot(self.book, [1])
        self.assertEqual(settle.classify(self.book, {'stillSuspect': [1]})[0], {})
        self.page(1, 'edited after the look')
        self.assertIn(1, settle.classify(self.book, {'stillSuspect': [1]})[0])

    def test_a_page_the_linter_no_longer_suspects_is_settled(self):
        self.page(1, 'one'); self.verdict(1, changed=True, unresolved=0, unreadable=0)
        self.assertEqual(settle.classify(self.book, {'stillSuspect': [1]}, suspects=set())[0], {})
        self.assertIn(1, settle.classify(self.book, {'stillSuspect': [1]}, suspects={1})[0])

    def test_an_undecided_hunk_stays_open_whatever_the_linter_says(self):
        self.page(1, 'one'); self.verdict(1, changed=False, unresolved=2, unreadable=0)
        settle.snapshot(self.book, [1])
        self.assertIn(1, settle.classify(self.book, {'stillSuspect': [1]}, judged=[1], suspects=set())[0])

    def test_no_answer_and_no_mark_stay_open(self):
        self.page(1, 'one'); self.page(2, 'no mark'); self.verdict(2, unresolved=0, unreadable=1)
        self.assertEqual(sorted(settle.classify(self.book, {'unjudged': [1]}, suspects=set())[0]), [1, 2])

    def test_without_page_images_the_linter_has_no_say(self):
        self.assertIsNone(settle.lint_suspects(self.book))


class Spots(Book):
    def test_a_box_in_a_crop_comes_back_to_the_same_place(self):
        import fitz
        clip, word = fitz.Rect(100, 200, 300, 600), fitz.Rect(150, 500, 170, 510)
        for m in (fitz.Matrix(3, 3), fitz.Matrix(3, 3).prerotate(90)):
            drawn, w = clip * m, word * m
            box = [(w.x0 - drawn.x0) / drawn.width, (w.y0 - drawn.y0) / drawn.height, (w.x1 - drawn.x0) / drawn.width, (w.y1 - drawn.y0) / drawn.height]
            got = crop.spot_rect({'clip': list(clip), 'matrix': list(m)}, box)
            for a, b in zip(got, word):
                self.assertAlmostEqual(a, b, places=2)

    def test_only_a_disputed_hunk_gets_a_closer_crop(self):
        import fitz
        doc = fitz.open(); page = doc.new_page(width=400, height=600)
        crop.index_crop(self.book / 'crops', 1, '1.tile0.webp', page.rect, fitz.Matrix(2, 2))
        spot = {'crop': 'crops/1.tile0.webp', 'box': [0.4, 0.4, 0.5, 0.45]}
        self.verdict(1, hunks=[{'open': 'disputed', 'spot': spot}, {'open': 'unreadable', 'spot': spot}, {'open': 'disputed'},
                               {'open': 'disputed', 'spot': {'crop': 'crops/9.webp', 'box': [0, 0, 1, 1]}}])
        (self.book / 'crops' / '1.spot7.webp').touch()
        self.assertEqual([f['file'] for f in crop.spots(self.book, page, 1)], ['crops/1.spot0.webp'])
        self.assertEqual([f.name for f in (self.book / 'crops').glob('1.spot*')], ['1.spot0.webp'], 'an old spot does not stay behind')
        self.assertEqual(crop.spots(self.book, page, 2), [])


class LocalRead(unittest.TestCase):
    def test_which_side_a_third_read_takes(self):
        page = local.words('أن **تعبير** «رفاهية» عام ١٩٣٧م، ٥٦٫٥')
        self.assertEqual(local.side(page, 'تعبير', 'تعيير'), 'right')
        self.assertEqual(local.side(page, 'تعيير', 'تعبير'), 'wrong')
        self.assertEqual(local.side(page, '٥٦٫٥', '٥٥٫٥'), 'right')
        self.assertIsNone(local.side(page, 'كلمة', 'أخرى'))
        self.assertIsNone(local.side(page, 'تعبير .', 'تعبير.'), 'spacing is not a question')
        self.assertEqual(local.side(page, 'تعبير رفاهية', 'تعبير'), 'right', 'the longer wording decides')


if __name__ == '__main__':
    unittest.main()
