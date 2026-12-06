-- Add explicit appreciation reaction_type support while keeping one reaction per member per post
alter table public.reactions
  add column if not exists reaction_type text not null default 'heart'
  check (reaction_type in ('heart', 'dua', 'mashaallah', 'subhanallah', 'ameen'));
