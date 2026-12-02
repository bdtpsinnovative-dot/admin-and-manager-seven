-- Run this once in the Supabase SQL Editor to persist allow_ontop on the discounts table:
ALTER TABLE public.discounts
  ADD COLUMN IF NOT EXISTS allow_ontop boolean NOT NULL DEFAULT true;
