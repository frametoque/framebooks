import { Loader } from "@/components/ui/Loader";

export default function PosLoading() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[#0B0F17]">
      <Loader size="lg" />
    </div>
  );
}
