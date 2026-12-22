"use client";

import React, { useState, useEffect } from "react";
import KitBriefingSignup from "@/components/kit/KitBriefingSignup";

interface PremiumGateProps {
  isPremium: boolean;
  children: React.ReactNode;
}

export default function PremiumGate({ isPremium, children }: PremiumGateProps) {
  const [hasAccess, setHasAccess] = useState(false);

  useEffect(() => {
    if (!isPremium) {
      setHasAccess(true);
      return;
    }
    try {
      const sub = localStorage.getItem("konative_subscription");
      if (sub) {
        const parsed = JSON.parse(sub);
        if (parsed.status === "active") setHasAccess(true);
      }
    } catch {
      // ignore
    }
  }, [isPremium]);

  const grantAccess = (email: string) => {
    localStorage.setItem(
      "konative_subscription",
      JSON.stringify({ email, status: "active" }),
    );
    setHasAccess(true);
  };

  if (hasAccess) return <>{children}</>;

  return (
    <div className="premium-gate">
      <div className="premium-gate__preview">{children}</div>
      <div className="premium-gate__overlay">
        <div className="premium-gate__cta">
          <h3>Premium Content</h3>
          <p>Subscribe to access this content and our full intelligence feed.</p>
          <KitBriefingSignup
            inputId="premium-gate-email"
            submitLabel="Get access"
            helperText=""
            onSubscribed={() => grantAccess("")}
          />
        </div>
      </div>
    </div>
  );
}