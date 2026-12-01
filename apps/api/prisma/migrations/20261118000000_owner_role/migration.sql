-- A company owner role. Added in its own migration so later migrations can use the new value.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'OWNER' BEFORE 'ADMIN';
