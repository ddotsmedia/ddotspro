import type { PostView } from "@relay/contracts";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PostCard } from "../../../../components/posts";
import { apiGet } from "../../../../lib/api";
import { open, type PageProps } from "../../../../lib/page";

type Props = PageProps<{ id: string }>;
const getPost = cache((id: string) => apiGet<PostView>(`/v1/posts/${encodeURIComponent(id)}`));

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { params, home } = await open(props);
  const post = await getPost(params.id);
  if (!post) return {};
  return {
    title: post.title ?? post.authorName,
    description: post.body.slice(0, 160),
    alternates: { canonical: `${home}/posts/${post.id}` },
    robots: { index: post.audience === "everyone" },
  };
}

export default async function Post(props: Props) {
  const { t, locale, params } = await open(props);
  const post = await getPost(params.id);
  if (!post) notFound();
  return <PostCard t={t} locale={locale} post={post} full />;
}
