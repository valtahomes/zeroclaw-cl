export interface Session {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: unknown[];
  status: 'active';
}
