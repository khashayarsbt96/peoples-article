import StoryListPage from "../_components/StoryListPage";

export default function FakeNewsPage({ params }: PageProps<"/[lang]/fake-news">) {
  return <StoryListPage params={params} page="fakeNews" />;
}
