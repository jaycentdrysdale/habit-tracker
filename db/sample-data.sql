/* =============================================================================
   Streakly — sample data and example queries
   Run after schema.sql. Creates one demo user with three habits and a few
   days of history, then shows today's list, streaks and the weekly grid.
   Safe to re-run: it removes the demo user (and their habits) first.
   ============================================================================= */
-- Run this connected to YOUR app database (in Azure SQL: the database you created;
-- on SQL Server: e.g. Streakly). It never switches databases itself, because
-- Azure SQL Database doesn't support USE. Stops if you're connected to a system database.
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
BEGIN
    RAISERROR(N'Connect to your Streakly database first (not %s), then run this script again.', 16, 1, DB_NAME()) WITH NOWAIT;
    SET NOEXEC ON;   -- skip every following batch
END
GO
SET NOCOUNT ON;

DELETE FROM dbo.Users WHERE Email = N'demo@streakly.app';   -- cascades to habits & completions

DECLARE @UserId UNIQUEIDENTIFIER, @Today DATE;
DECLARE @Ids TABLE (UserId UNIQUEIDENTIFIER);

INSERT dbo.Users (Email, DisplayName, TimeZone)
OUTPUT inserted.UserId INTO @Ids
VALUES (N'demo@streakly.app', N'Demo User', N'Eastern Standard Time');

SELECT @UserId = UserId FROM @Ids;
SET @Today = dbo.fn_UserToday(@UserId);

-- Three habits (same as the app's demo)
DECLARE @Water UNIQUEIDENTIFIER, @Read UNIQUEIDENTIFIER, @Walk UNIQUEIDENTIFIER;
DECLARE @h TABLE (HabitId UNIQUEIDENTIFIER);

INSERT @h EXEC dbo.usp_AddHabit @UserId, N'Drink water',   N'💧', '#2B9BE0';
SELECT @Water = HabitId FROM @h; DELETE @h;
INSERT @h EXEC dbo.usp_AddHabit @UserId, N'Read 20 pages', N'📚', '#8A63F0';
SELECT @Read  = HabitId FROM @h; DELETE @h;
INSERT @h EXEC dbo.usp_AddHabit @UserId, N'Morning walk',  N'🚶', '#2FAE73';
SELECT @Walk  = HabitId FROM @h; DELETE @h;

-- History: water 6 days ending yesterday, reading today+yesterday+3 days earlier,
-- walk 12 days ending today
INSERT dbo.HabitCompletions (HabitId, CompletedOn)
SELECT @Water, DATEADD(DAY, -n, @Today) FROM (VALUES (1),(2),(3),(4),(5),(6),(8)) AS d(n)
UNION ALL
SELECT @Read,  DATEADD(DAY, -n, @Today) FROM (VALUES (0),(1),(2),(4),(5)) AS d(n)
UNION ALL
SELECT @Walk,  DATEADD(DAY, -n, @Today) FROM (VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9),(10),(11)) AS d(n);

-- Tick "Drink water" for today through the procedure (returns IsDone = 1)
EXEC dbo.usp_ToggleCompletion @UserId = @UserId, @HabitId = @Water;

/* ---- Example queries the app would use ---------------------------------- */

-- Today screen: habits with streaks (expected: water 7, reading 3, walk 12 — all done today)
SELECT Emoji, Name, CurrentStreak, BestStreak, DoneToday
FROM   dbo.fn_HabitStreaks(@UserId, @Today)
ORDER BY Name;

-- Week screen: Monday–Sunday grid
SELECT Emoji, Name, Day, DATENAME(WEEKDAY, Day) AS Weekday, IsDone
FROM   dbo.fn_WeekGrid(@UserId, @Today)
ORDER BY SortOrder, Day;
GO

-- Turn statement execution back on for this session (in case the database check stopped it).
SET NOEXEC OFF;
GO
