import { redirect, notFound } from "next/navigation";

/** Legacy olympiad URLs → real browse/topic routes. */
const OLYMPIAD_REDIRECTS: Record<string, string> = {
  "amc-8": "/browse#amc-8",
  "amc-10": "/browse#amc-10",
  "amc-12": "/browse#amc-12",
  aime: "/browse#aime",
};

interface PageProps {
  params: Promise<{ slug: string }>;
}

export default async function OlympiadPage({ params }: PageProps) {
  const { slug } = await params;
  const target = OLYMPIAD_REDIRECTS[slug?.toLowerCase() ?? ""];
  if (target) redirect(target);
  notFound();
}
