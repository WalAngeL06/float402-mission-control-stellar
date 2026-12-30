import type { Metadata } from "next";
import MissionRescueConsole from "@/components/mission-rescue-console";

export const metadata: Metadata = {
  title: "Mission Rescue & Risk Radar · Float402 Mission Control",
  description:
    "9-stage R9 MissionVault v2 rescue simulation: contain unknown delivery, hold paused allocations without double-pay, fail over via Owner approve_pair(), and reclaim 0.68 USDC cleanly.",
};

export default function RescuePage() {
  return <MissionRescueConsole />;
}
