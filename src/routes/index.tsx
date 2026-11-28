import { createFileRoute, redirect } from "@tanstack/react-router";

// The app has two pages, Sector charts and Sector overview; "/" opens Sector charts.
export const Route = createFileRoute("/")({
  beforeLoad: () => { throw redirect({ to: "/sector-charts" }); },
});
