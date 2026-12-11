import { redirect, notFound } from "next/navigation";
import { AMC_BROWSE_TOPICS } from "@/lib/competitions";
import { topicToSlug } from "@/lib/curriculumStreams";

const SLUG_TO_VARIANT: Record<string, string> = {
  "amc-8": "8",
  "amc-10": "10",
  "amc-12": "12",
  aime: "aime",
};

interface PageProps {
  params: Promise<{ slug: string; topic: string }>;
}

export default async function OlympiadTopicPage({ params }: PageProps) {
  const { slug, topic: topicSlug } = await params;
  const variant = SLUG_TO_VARIANT[slug?.toLowerCase() ?? ""];
  if (!variant) notFound();

  const allowed = new Set(AMC_BROWSE_TOPICS.map((t) => topicToSlug(t)));
  if (topicSlug && allowed.has(topicSlug.toLowerCase())) {
    redirect(`/amc/${variant}/${topicSlug.toLowerCase()}`);
  }
  redirect(`/browse#${variant === "aime" ? "aime" : `amc-${variant}`}`);
}
