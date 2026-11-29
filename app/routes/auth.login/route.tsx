import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useActionData, useLoaderData } from "@remix-run/react";
import {
  AppProvider as PolarisAppProvider,
  BlockStack,
  Card,
  Page,
  Text,
} from "@shopify/polaris";
import polarisTranslations from "@shopify/polaris/locales/en.json";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { login } from "../../shopify.server";

import { loginErrorMessage } from "./error.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return { errors, polarisTranslations };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const errors = loginErrorMessage(await login(request));

  return {
    errors,
  };
};

// No shop-domain form: apps must be installed and opened from Shopify, never by
// typing a myshopify.com address (App Store requirement 2.3.1). Shopify links that
// carry ?shop= are still handled by login() in the loader above.
export default function Auth() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const { errors } = actionData || loaderData;

  return (
    <PolarisAppProvider i18n={loaderData.polarisTranslations}>
      <Page>
        <Card>
          <BlockStack gap="200">
            <Text variant="headingMd" as="h2">
              Open Social Wall from Shopify
            </Text>
            <Text as="p">
              Install Social Wall from the Shopify App Store, or open it from Apps in your Shopify admin.
            </Text>
            {errors.shop && (
              <Text as="p" tone="critical">
                {errors.shop}
              </Text>
            )}
          </BlockStack>
        </Card>
      </Page>
    </PolarisAppProvider>
  );
}
