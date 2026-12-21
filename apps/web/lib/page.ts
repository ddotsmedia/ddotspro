import { notFound } from "next/navigation";
import { getDictionary, isLocale } from "./i18n";

export type PageProps<P = object> = {
  params: Promise<{ locale: string } & P>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** What every page starts with: its route values, texts and single-valued query. */
export async function open<P>(props: PageProps<P>) {
  const [params, raw] = await Promise.all([props.params, props.searchParams]);
  const { locale } = params;
  if (!isLocale(locale)) notFound();
  const query = (name: string) => {
    const value = raw[name];
    return typeof value === "string" ? value : undefined;
  };
  return { params, locale, query, t: getDictionary(locale), home: `/${locale}` };
}
