import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import IncomingTransfers from "@/components/property/IncomingTransfers";
import OnboardingWizard from "@/components/dashboard/OnboardingWizard";

const AddHome = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const handleComplete = async (propertyId?: string | null) => {
    if (!user || !propertyId) return navigate("/portfolio", { replace: true });
    const { data } = await supabase.from("properties").select("slug").eq("id", propertyId).maybeSingle();
    await queryClient.refetchQueries({ queryKey: ["reachable_properties"] });
    navigate(data?.slug ? `/p/${data.slug}` : "/portfolio", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-4 py-8 sm:px-8">
        <IncomingTransfers />
        <OnboardingWizard onComplete={handleComplete} />
      </div>
    </div>
  );
};

export default AddHome;
