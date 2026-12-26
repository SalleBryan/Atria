/** The staff console, fetched when a colleague opens it. */

import { Navigate, Route, Routes } from "react-router-dom";

import { staffRoutes } from "./routes";

export default function Console() {
  return (
    <Routes>
      {staffRoutes}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
