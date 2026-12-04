import { ReactNode } from 'react';
import type { AccessibilityRole } from 'react-native';

export interface SettingMenuProps {
  id: number;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  accessibilityRole?: AccessibilityRole;
  onPress?: () => void;
  enableSwitch?: boolean;
  toggleValue?: boolean;
  onValueChange?: () => void;
  testID?: string;
  hideMenu?: boolean;
  backup?: boolean;
  manualAssetBackupStatus?: boolean;
  hasCompletedManualBackup?: boolean;
}
