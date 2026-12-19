import { Suspense } from 'react';
import { DashboardDetails } from '@/modules/dashboard/components/DashboardModule';
import { AppShell } from '@/shared/components/AppShell';

export default function DetailsPage() {
  return <AppShell><Suspense><DashboardDetails /></Suspense></AppShell>;
}
