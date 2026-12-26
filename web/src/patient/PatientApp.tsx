/** The patient app, fetched when a patient opens it. */

import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { fetchRest, patientRoutes } from "./routes";

export default function PatientApp() {
  useEffect(fetchRest, []);
  return (
    <Routes>
      {patientRoutes}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
