import { Loader } from "@/components/ui/Loader";

export default function DashboardLoading() {
  return (
    <div className="flex min-h-[60vh] w-full items-center justify-center">
      <Loader size="lg" />
    </div>
  );
}
