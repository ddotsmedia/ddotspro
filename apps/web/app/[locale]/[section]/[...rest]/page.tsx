import { notFound } from "next/navigation";

/** Any deeper unknown address gets the translated "not found" page. */
export default function Unknown() {
  notFound();
}
