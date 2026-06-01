import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router-dom";
import { router } from "./router";
import { queryClient } from "./query-client";
import { AuthGate } from "./components/AuthGate";
import { installApiInterceptors } from "./api/request";
import "./index.css";

installApiInterceptors();

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <AuthGate>
      <RouterProvider router={router} />
    </AuthGate>
  </QueryClientProvider>
);
