import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form, useLoaderData } from "@remix-run/react";

import { login } from "../../shopify.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);

  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>Social Wall</h1>
        <p className={styles.text}>
          Turn verified buyers' photos and videos into an interactive wall that sells your products.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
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
