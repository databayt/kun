"""python3 -m unittest .claude/skills/textbook/scripts/textbook_wordcheck_test.py"""
import importlib.util, unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('wc', Path(__file__).with_name('textbook-wordcheck.py'))
wc = importlib.util.module_from_spec(spec); spec.loader.exec_module(wc)


class Suspects(unittest.TestCase):
    def test_the_same_text_through_the_scrambled_layer_is_clean(self):
        self.assertEqual(wc.suspects('تتميز الثمار التي تنترث بو�ساطة املاء', 'تتميز الثمار التي تنتثر بوساطة الماء'), [])

    def test_a_wrong_letter_both_reads_shared(self):
        self.assertEqual(wc.suspects('يف املاء وتثقب املادة', 'في الماء وتنقب المادة'), [('letter', 'وتثقب', 'وتنقب')])

    def test_a_silent_spelling_correction(self):
        self.assertEqual(wc.suspects('الطاقة الكيمائية من', 'الطاقة الكيميائية من')[0][0], 'length')

    def test_a_dropped_word(self):
        self.assertEqual(wc.suspects('فاأعطت نباتات جميعها ذ�ت قرون', 'فأعطت نباتات ذات قرون'), [('missing', 'جميعها', '')])

    def test_a_word_the_layer_splits_is_not_a_suspect(self):
        self.assertEqual(wc.suspects('البي�ض املخ�ص ب داخل', 'البيض المخصب داخل'), [])

    def test_a_running_head_is_ignored(self):
        self.assertEqual(wc.suspects('الرتبة ثانوي', 'التربة', {wc.key('ثانوي')}), [])


if __name__ == '__main__':
    unittest.main()
