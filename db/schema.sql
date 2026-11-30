/* =============================================================================
   Streakly — SQL Server database schema
   -----------------------------------------------------------------------------
   Creates the Streakly database with users, habits and daily completions,
   plus helpers for streaks, the weekly grid and ticking a habit on/off.

   Target:     Azure SQL Database, or SQL Server 2017 or later
               (uses CREATE OR ALTER, AT TIME ZONE, filtered indexes)
   Safe to re-run: tables are only created if missing; functions, views and
               procedures are created or updated in place. No data is dropped.

   How the tables map to the app (src/types.ts):
     Habit.id          -> Habits.HabitId
     Habit.name        -> Habits.Name          (max 40 chars, same as the app)
     Habit.emoji       -> Habits.Emoji
     Habit.color       -> Habits.Color         ('#RRGGBB')
     Habit.createdAt   -> Habits.CreatedOn     (a date, like the app's 'YYYY-MM-DD')
     Habit.completions -> HabitCompletions     (one row per habit per day)

   Run in SSMS / Azure Data Studio, or:
     sqlcmd -S localhost -d Streakly -E -f 65001 -i db\schema.sql      (Windows login)
     sqlcmd -S <server> -d <database> -U <user> -P <password> -f 65001 -i db\schema.sql
   (-f 65001 reads the file as UTF-8 so the emoji in comments survive.)
   ============================================================================= */

SET NOCOUNT ON;
-- Required for the filtered index and stored in each procedure/function.
-- (sqlcmd turns QUOTED_IDENTIFIER off by default.)
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------------------
   1. Database
   Create the database first, then connect to it and run this script:
     - Azure SQL: create it in the Azure portal.
     - SQL Server: CREATE DATABASE Streakly;  then connect to Streakly.
   --------------------------------------------------------------------------- */
-- Run this connected to YOUR app database (in Azure SQL: the database you created;
-- on SQL Server: e.g. Streakly). It never switches databases itself, because
-- Azure SQL Database doesn't support USE. Stops if you're connected to a system database.
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
BEGIN
    RAISERROR(N'Connect to your Streakly database first (not %s), then run this script again.', 16, 1, DB_NAME()) WITH NOWAIT;
    SET NOEXEC ON;   -- skip every following batch
END
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

/* ---------------------------------------------------------------------------
   2. Users
   One row per person. Habits and completions belong to a user.
   TimeZone decides what "today" means for that user's streaks. It is a
   Windows time zone name because that is what SQL Server's AT TIME ZONE
   understands (see sys.time_zone_info), e.g. 'Eastern Standard Time'.
   --------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.Users', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Users
    (
        UserId        UNIQUEIDENTIFIER NOT NULL
                      CONSTRAINT DF_Users_UserId DEFAULT NEWSEQUENTIALID(),
        Email         NVARCHAR(256)    NOT NULL,
        DisplayName   NVARCHAR(100)    NOT NULL,
        -- Store only a salted hash (e.g. from ASP.NET Identity, bcrypt or Argon2),
        -- never a password. NULL when the user signs in with an external provider.
        PasswordHash  NVARCHAR(500)    NULL,
        TimeZone      NVARCHAR(64)     NOT NULL
                      CONSTRAINT DF_Users_TimeZone DEFAULT N'UTC',
        IsActive      BIT              NOT NULL
                      CONSTRAINT DF_Users_IsActive DEFAULT 1,
        CreatedAt     DATETIME2(0)     NOT NULL
                      CONSTRAINT DF_Users_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt     DATETIME2(0)     NOT NULL
                      CONSTRAINT DF_Users_UpdatedAt DEFAULT SYSUTCDATETIME(),
        LastLoginAt   DATETIME2(0)     NULL,

        CONSTRAINT PK_Users PRIMARY KEY CLUSTERED (UserId),
        CONSTRAINT UQ_Users_Email UNIQUE (Email),
        CONSTRAINT CK_Users_Email CHECK (Email LIKE N'%_@_%._%'),
        CONSTRAINT CK_Users_DisplayName CHECK (LEN(LTRIM(RTRIM(DisplayName))) > 0)
    );
END
GO

/* ---------------------------------------------------------------------------
   3. Habits
   A user's habit. Deleting a habit in the app sets ArchivedAt instead of
   removing the row, so its history is kept; a hard DELETE also works and
   removes its completions (cascade).
   --------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.Habits', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Habits
    (
        HabitId    UNIQUEIDENTIFIER NOT NULL
                   CONSTRAINT DF_Habits_HabitId DEFAULT NEWSEQUENTIALID(),
        UserId     UNIQUEIDENTIFIER NOT NULL,
        Name       NVARCHAR(40)     NOT NULL,   -- the app limits names to 40 characters
        Emoji      NVARCHAR(16)     NOT NULL    -- room for multi-part emoji (e.g. 🧘‍♀️)
                   CONSTRAINT DF_Habits_Emoji DEFAULT NCHAR(9989),  -- ✅
        Color      CHAR(7)          NOT NULL    -- '#RRGGBB'
                   CONSTRAINT DF_Habits_Color DEFAULT '#F26B35',
        SortOrder  INT              NOT NULL
                   CONSTRAINT DF_Habits_SortOrder DEFAULT 0,
        CreatedOn  DATE             NOT NULL
                   CONSTRAINT DF_Habits_CreatedOn DEFAULT CAST(SYSUTCDATETIME() AS DATE),
        CreatedAt  DATETIME2(0)     NOT NULL
                   CONSTRAINT DF_Habits_CreatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedAt  DATETIME2(0)     NOT NULL
                   CONSTRAINT DF_Habits_UpdatedAt DEFAULT SYSUTCDATETIME(),
        ArchivedAt DATETIME2(0)     NULL,       -- NULL = active

        CONSTRAINT PK_Habits PRIMARY KEY CLUSTERED (HabitId),
        CONSTRAINT FK_Habits_Users FOREIGN KEY (UserId)
            REFERENCES dbo.Users (UserId) ON DELETE CASCADE,
        CONSTRAINT CK_Habits_Name  CHECK (LEN(LTRIM(RTRIM(Name))) > 0),
        CONSTRAINT CK_Habits_Emoji CHECK (LEN(Emoji) > 0),
        CONSTRAINT CK_Habits_Color CHECK (Color LIKE '#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]')
    );
END
GO

-- A user's active habits, in display order (the Today screen).
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Habits_User_Active' AND object_id = OBJECT_ID(N'dbo.Habits'))
    CREATE NONCLUSTERED INDEX IX_Habits_User_Active
        ON dbo.Habits (UserId, SortOrder)
        INCLUDE (Name, Emoji, Color, CreatedOn)
        WHERE ArchivedAt IS NULL;
GO

/* ---------------------------------------------------------------------------
   4. HabitCompletions
   One row for each day a habit was ticked off. The primary key makes a
   habit-day unique, matching the app: ticking twice can't double-count.
   CompletedOn is the user's local date, not a UTC timestamp.
   --------------------------------------------------------------------------- */
IF OBJECT_ID(N'dbo.HabitCompletions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.HabitCompletions
    (
        HabitId     UNIQUEIDENTIFIER NOT NULL,
        CompletedOn DATE             NOT NULL,
        CreatedAt   DATETIME2(0)     NOT NULL
                    CONSTRAINT DF_HabitCompletions_CreatedAt DEFAULT SYSUTCDATETIME(),

        CONSTRAINT PK_HabitCompletions PRIMARY KEY CLUSTERED (HabitId, CompletedOn),
        CONSTRAINT FK_HabitCompletions_Habits FOREIGN KEY (HabitId)
            REFERENCES dbo.Habits (HabitId) ON DELETE CASCADE
    );
END
GO

/* ---------------------------------------------------------------------------
   5. "Today" for a user, in their own time zone
   --------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_UserToday (@UserId UNIQUEIDENTIFIER)
RETURNS DATE
AS
BEGIN
    DECLARE @tz NVARCHAR(64) =
        (SELECT TimeZone FROM dbo.Users WHERE UserId = @UserId);

    RETURN CAST(SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE COALESCE(@tz, N'UTC') AS DATE);
END
GO

/* ---------------------------------------------------------------------------
   6. Streaks for each of a user's active habits
   Same rules as the app (src/lib/streaks.ts):
     - Current streak = consecutive days ending today. If today isn't ticked
       yet, it counts back from yesterday: the streak isn't broken until the
       day is over.
     - Best streak = longest run of consecutive days ever.
   Uses the "gaps and islands" technique: consecutive dates minus their row
   number land on the same anchor date, so each run groups together.

   Usage:  SELECT * FROM dbo.fn_HabitStreaks(@UserId, dbo.fn_UserToday(@UserId));
   --------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_HabitStreaks (@UserId UNIQUEIDENTIFIER, @Today DATE)
RETURNS TABLE
AS
RETURN
    WITH Days AS
    (
        SELECT  c.HabitId,
                c.CompletedOn,
                DATEADD(DAY,
                        -CAST(ROW_NUMBER() OVER (PARTITION BY c.HabitId ORDER BY c.CompletedOn) AS INT),
                        c.CompletedOn) AS RunAnchor
        FROM    dbo.HabitCompletions AS c
        JOIN    dbo.Habits AS h ON h.HabitId = c.HabitId
        WHERE   h.UserId = @UserId
          AND   h.ArchivedAt IS NULL
          AND   c.CompletedOn <= @Today          -- ignore anything dated in the future
    ),
    Runs AS
    (
        SELECT  HabitId,
                MAX(CompletedOn) AS RunEnd,
                COUNT(*)         AS RunLength
        FROM    Days
        GROUP BY HabitId, RunAnchor
    )
    SELECT  h.HabitId,
            h.Name,
            h.Emoji,
            h.Color,
            CurrentStreak = COALESCE(MAX(CASE WHEN r.RunEnd >= DATEADD(DAY, -1, @Today)
                                              THEN r.RunLength END), 0),
            BestStreak    = COALESCE(MAX(r.RunLength), 0),
            DoneToday     = CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.HabitCompletions AS t
                                                   WHERE t.HabitId = h.HabitId
                                                     AND t.CompletedOn = @Today)
                                      THEN 1 ELSE 0 END AS BIT)
    FROM    dbo.Habits AS h
    LEFT JOIN Runs AS r ON r.HabitId = h.HabitId
    WHERE   h.UserId = @UserId
      AND   h.ArchivedAt IS NULL
    GROUP BY h.HabitId, h.Name, h.Emoji, h.Color, h.SortOrder;
GO

/* ---------------------------------------------------------------------------
   7. Weekly grid (Monday–Sunday), one row per habit per day
   Usage:  SELECT * FROM dbo.fn_WeekGrid(@UserId, dbo.fn_UserToday(@UserId))
           ORDER BY SortOrder, Day;
   --------------------------------------------------------------------------- */
CREATE OR ALTER FUNCTION dbo.fn_WeekGrid (@UserId UNIQUEIDENTIFIER, @AnyDayInWeek DATE)
RETURNS TABLE
AS
RETURN
    WITH Monday AS
    (
        -- Days since Monday, independent of the server's DATEFIRST setting
        -- (0001-01-01 was a Monday).
        SELECT DATEADD(DAY, -(DATEDIFF(DAY, CAST('00010101' AS DATE), @AnyDayInWeek) % 7), @AnyDayInWeek) AS WeekStart
    ),
    Week AS
    (
        SELECT DATEADD(DAY, n.n, m.WeekStart) AS Day
        FROM   Monday AS m
        CROSS JOIN (VALUES (0),(1),(2),(3),(4),(5),(6)) AS n(n)
    )
    SELECT  h.HabitId,
            h.Name,
            h.Emoji,
            h.Color,
            h.SortOrder,
            w.Day,
            IsDone = CAST(CASE WHEN c.HabitId IS NULL THEN 0 ELSE 1 END AS BIT)
    FROM    dbo.Habits AS h
    CROSS JOIN Week AS w
    LEFT JOIN dbo.HabitCompletions AS c
           ON c.HabitId = h.HabitId
          AND c.CompletedOn = w.Day
    WHERE   h.UserId = @UserId
      AND   h.ArchivedAt IS NULL;
GO

/* ---------------------------------------------------------------------------
   8. Tick / untick a habit for a day (the check button and grid squares)
   Checks the habit belongs to the user, so one user can't change another's.
   Returns the new state: IsDone = 1 if now ticked, 0 if now unticked.
   --------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_ToggleCompletion
    @UserId UNIQUEIDENTIFIER,
    @HabitId UNIQUEIDENTIFIER,
    @Day DATE = NULL            -- defaults to the user's today
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @Day IS NULL SET @Day = dbo.fn_UserToday(@UserId);

    IF NOT EXISTS (SELECT 1 FROM dbo.Habits
                   WHERE HabitId = @HabitId AND UserId = @UserId AND ArchivedAt IS NULL)
        THROW 50001, N'Habit not found for this user.', 1;

    IF @Day > dbo.fn_UserToday(@UserId)
        THROW 50002, N'Can''t complete a habit on a future day.', 1;

    BEGIN TRANSACTION;

    DELETE FROM dbo.HabitCompletions WITH (HOLDLOCK)
    WHERE  HabitId = @HabitId AND CompletedOn = @Day;

    IF @@ROWCOUNT = 0
    BEGIN
        INSERT dbo.HabitCompletions (HabitId, CompletedOn) VALUES (@HabitId, @Day);
        COMMIT;
        SELECT CAST(1 AS BIT) AS IsDone;
        RETURN;
    END

    COMMIT;
    SELECT CAST(0 AS BIT) AS IsDone;
END
GO

/* ---------------------------------------------------------------------------
   9. Add a habit (puts it at the end of the user's list)
   --------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_AddHabit
    @UserId UNIQUEIDENTIFIER,
    @Name   NVARCHAR(40),
    @Emoji  NVARCHAR(16),
    @Color  CHAR(7)
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE UserId = @UserId AND IsActive = 1)
        THROW 50003, N'User not found.', 1;

    DECLARE @New TABLE (HabitId UNIQUEIDENTIFIER);

    INSERT dbo.Habits (UserId, Name, Emoji, Color, SortOrder, CreatedOn)
    OUTPUT inserted.HabitId INTO @New
    SELECT @UserId,
           LTRIM(RTRIM(@Name)),
           @Emoji,
           @Color,
           COALESCE(MAX(SortOrder) + 1, 0),
           dbo.fn_UserToday(@UserId)
    FROM   dbo.Habits WITH (UPDLOCK, HOLDLOCK)
    WHERE  UserId = @UserId;

    SELECT HabitId FROM @New;
END
GO

/* ---------------------------------------------------------------------------
   10. Archive (soft-delete) a habit — keeps its history
   --------------------------------------------------------------------------- */
CREATE OR ALTER PROCEDURE dbo.usp_ArchiveHabit
    @UserId  UNIQUEIDENTIFIER,
    @HabitId UNIQUEIDENTIFIER
AS
BEGIN
    SET NOCOUNT ON;

    UPDATE dbo.Habits
    SET    ArchivedAt = SYSUTCDATETIME(),
           UpdatedAt  = SYSUTCDATETIME()
    WHERE  HabitId = @HabitId
      AND  UserId  = @UserId
      AND  ArchivedAt IS NULL;

    IF @@ROWCOUNT = 0
        THROW 50001, N'Habit not found for this user.', 1;
END
GO

PRINT N'Streakly schema is ready.';
GO

-- Turn statement execution back on for this session (in case the database check stopped it).
SET NOEXEC OFF;
GO
