// The Barn's links: Next.js's, but nothing is fetched before it is clicked.
// Fetched ahead, every link on a page would count against the visitor's limit,
// which the pages share with the API (Q95).
import NextLink from "next/link";
import type { ComponentProps } from "react";

export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
