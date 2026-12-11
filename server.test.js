const test = require("node:test");
const assert = require("node:assert/strict");
const { safeSlug, cleanStory } = require("./server");

test("safeSlug produces a readable, URL-safe slug", () => {
  assert.equal(safeSlug("A Local Story: Café Reopens!"), "a-local-story-cafe-reopens");
  assert.equal(safeSlug("..."), "news-story");
});

test("cleanStory requires headline and article and disambiguates slugs", () => {
  const existing = [{ id: "old", slug: "community-update" }];
  assert.throws(() => cleanStory({ title: "Headline" }, null, []), /headline and article/);
  const story = cleanStory({ title: "Community update", article: "First paragraph" }, null, existing);
  assert.equal(story.slug, "community-update-2");
  assert.equal(story.published, false);
  assert.equal(story.presenter, "solo");
});
