import { PlaceholderScreen } from '@/components/PlaceholderScreen';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useAuth } from '@/auth/AuthProvider';

export default function TherapistProfileScreen() {
  const { signOut } = useAuth();

  return (
    <PlaceholderScreen title="Profile" description="Your account details will appear here.">
      <PrimaryButton label="Sign out" variant="secondary" onPress={signOut} />
    </PlaceholderScreen>
  );
}
