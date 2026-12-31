import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_articles", ROOT / "build_articles.py")
ba = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ba)

POSTS_DATA, MANIFEST = ba.load()
POSTS = {p["slug"]: p for p in POSTS_DATA["posts"]}

ACADEMIC = "academic-excellence-at-naggalama"
AFRICAN_UNION = "the-african-union-summit-mock-debate-2025"
NAIROBI = "the-school-debate-team-shines-in-nairobi"


class ArticleImageMatchingTests(unittest.TestCase):
    def test_unique_numeric_prefixed_files_match_remote_basenames(self):
        self.assertEqual(
            ba.find_local_image(
                "https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/2025/03/In-another-view.jpg?resize=600%2C338&ssl=1",
                MANIFEST,
                ACADEMIC,
            ),
            "61-In-another-view.jpg",
        )
        self.assertEqual(
            ba.find_local_image(
                "https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/2025/03/New-Girls-Dormitory.jpg?resize=600%2C338&ssl=1",
                MANIFEST,
                ACADEMIC,
            ),
            "64-New-Girls-Dormitory.jpg",
        )

    def test_exact_basename_match_still_wins(self):
        self.assertEqual(
            ba.find_local_image(
                "https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/2026/08/970A7854.JPG.jpeg?resize=600%2C400&ssl=1",
                MANIFEST,
                "st-josephs-naggalama-concludes-a-spectacular-2026-sports-season",
            ),
            "970A7854.JPG.jpeg",
        )

    def test_ambiguous_basename_only_matches_verified_article_mapping(self):
        url = "https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/image.jpeg"
        self.assertEqual(ba.find_local_image(url, MANIFEST, AFRICAN_UNION), "258-image.jpeg")
        self.assertEqual(ba.find_local_image(url, MANIFEST, NAIROBI), "345-image.jpeg")
        self.assertIsNone(ba.find_local_image(url, MANIFEST))
        self.assertIsNone(ba.find_local_image(url, MANIFEST, ACADEMIC))
        self.assertIsNone(ba.find_local_image(url, MANIFEST, "not-a-real-article"))

    def test_unknown_or_missing_local_files_keep_external_fallback(self):
        url = "https://example.org/images/not-in-manifest.jpg"
        self.assertIsNone(ba.find_local_image(url, MANIFEST, ACADEMIC))
        self.assertIsNone(ba.find_local_image(url, {"999": "999-missing.jpg"}, ACADEMIC))
        figure = ba.img_figure(url, "Alt text", MANIFEST, "../", ACADEMIC)
        self.assertIn(f'src="{url}"', figure)
        self.assertNotIn('src="../assets/img/', figure)

    def test_img_figure_outputs_local_path_and_dimensions(self):
        figure = ba.img_figure(
            "https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/2025/03/In-another-view.jpg?resize=600%2C338&ssl=1",
            "Dormitory view",
            MANIFEST,
            "../",
            ACADEMIC,
        )
        self.assertEqual(
            figure,
            '<figure><img src="../assets/img/web/61-In-another-view.jpg" alt="Dormitory view" width="600" height="338" loading="lazy"></figure>',
        )

    def test_render_body_uses_article_slug_for_ambiguous_matches(self):
        marker = "[[IMG:https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/image.jpeg|]]"
        self.assertIn(
            '../assets/img/web/258-image.jpg',
            ba.render_body(marker, MANIFEST, "../", AFRICAN_UNION),
        )
        self.assertIn(
            '../assets/img/web/345-image.jpg',
            ba.render_body(marker, MANIFEST, "../", NAIROBI),
        )
        fallback = ba.render_body(marker, MANIFEST, "../")
        self.assertIn("https://i0.wp.com/stjoseph-naggalama.sc.ug/wp-content/uploads/image.jpeg", fallback)

    def test_feat_local_keeps_existing_featured_image_selection(self):
        self.assertEqual(ba.feat_local(POSTS[ACADEMIC], MANIFEST), "62-Arial-View.jpg")
        self.assertEqual(ba.feat_local(POSTS[NAIROBI], MANIFEST), "debate.jpeg")
        self.assertEqual(ba.feat_local(POSTS["new-curriculum-takes-centre-stage"], MANIFEST), "s4-2024-scaled.jpg")


class SitemapAndSeoGenerationTests(unittest.TestCase):
    def test_sitemap_lists_public_pages_and_every_article(self):
        xml = ba.sitemap_xml(POSTS_DATA["posts"])
        self.assertIn("https://joshkb90.github.io/st-josephs-sss-naggalama/", xml)
        for slug in POSTS:
            self.assertIn(f"https://joshkb90.github.io/st-josephs-sss-naggalama/articles/{slug}.html", xml)
        self.assertNotIn("admin/", xml)
        self.assertNotIn("article.html", xml)

    def test_article_structured_data_is_complete(self):
        p = POSTS[ACADEMIC]
        title = ba.clean_title(p)
        desc = ba.excerpt(p, 160)
        url = ba.abs_url(f"articles/{p['slug']}.html")
        data = ba.article_jsonld(title, desc, url, ba.DEFAULT_OG_IMAGE, p["date"][:10])
        self.assertEqual(data["@type"], "NewsArticle")
        self.assertEqual(data["headline"], title)
        self.assertEqual(data["mainEntityOfPage"]["@id"], url)
        self.assertRegex(data["datePublished"], r"^\d{4}-\d{2}-\d{2}$")


if __name__ == "__main__":
    unittest.main()
