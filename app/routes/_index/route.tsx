import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: false };
};

export default function App() {
  useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Social Wall</h1>
        <p className={styles.text}>
          Turn verified buyers' photos and videos into an interactive wall that sells your products.
        </p>
        <p className={styles.text}>
          Install Social Wall from the Shopify App Store, then open it from your Shopify admin.
        </p>
        <ul className={styles.list}>
          <li>
            <strong>Verified buyers only</strong>. Every post comes from a customer who actually bought from you.
          </li>
          <li>
            <strong>A wall that sells</strong>. Shoppers explore real posts and add products to their cart right from them.
          </li>
          <li>
            <strong>You're in control</strong>. Approve every post, reward customers, and reuse posts with usage rights.
          </li>
        </ul>
        <p className={styles.legal}>
          <a href="/terms">Merchant Terms</a> · <a href="/privacy">Privacy Policy</a> ·{" "}
          <a href="/content-policy">Copyright &amp; Content Policy</a> · <a href="/security">Security</a>
        </p>
      </div>
    </div>
  );
}
