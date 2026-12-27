import { Button } from "@/components/ui/kit";

/** Opens the holdings simulation in the Lab. */
export function PortfolioSimulateLink() {
  return (
    <Button href="/simulation#watchlist-simulation" className="px-3 sm:px-5" title="Simulate your strategy in the Lab">
      Simulate
    </Button>
  );
}
