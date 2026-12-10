import StoryListPage from "../_components/StoryListPage";

export default function OnReviewPage({ params }: PageProps<"/[lang]/on-review">) {
  return <StoryListPage params={params} page="onReview" />;
}
