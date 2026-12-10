import StoryListPage from "../_components/StoryListPage";

export default function LatestPage({ params }: PageProps<"/[lang]/latest">) {
  return <StoryListPage params={params} page="latest" />;
}
