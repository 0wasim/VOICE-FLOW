import React from 'react';
import { BookOpen, FlaskConical, History, Mic, Shield, Users, Volume2 } from 'lucide-react';

export enum WorkspaceTab {
  STUDIO = 'STUDIO',
  LAB = 'LAB',
  CHARACTERS = 'CHARACTERS',
  NOVEL = 'NOVEL',
  READER = 'READER',
  HISTORY = 'HISTORY',
  ADMIN = 'ADMIN',
}

export interface WorkspaceTabItem {
  id: WorkspaceTab;
  icon: React.ReactNode;
  label: string;
}

export const buildWorkspaceTabs = (isAdmin: boolean): WorkspaceTabItem[] => {
  const base: WorkspaceTabItem[] = [
    { id: WorkspaceTab.STUDIO, icon: <Mic size={18} />, label: 'Studio' },
    { id: WorkspaceTab.LAB, icon: <FlaskConical size={18} />, label: 'Lab' },
    { id: WorkspaceTab.NOVEL, icon: <BookOpen size={18} />, label: 'Novel Workspace' },
    { id: WorkspaceTab.READER, icon: <Volume2 size={18} />, label: 'Reader' },
    { id: WorkspaceTab.CHARACTERS, icon: <Users size={18} />, label: 'Characters' },
    { id: WorkspaceTab.HISTORY, icon: <History size={18} />, label: 'History' },
  ];

  if (isAdmin) {
    base.push({ id: WorkspaceTab.ADMIN, icon: <Shield size={18} />, label: 'Admin' });
  }
  return base;
};
