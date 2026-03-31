using Quartz;

namespace Windowpane.App.Jobs;

public class JobSchedulerService
{
    private readonly ISchedulerFactory _schedulerFactory;

    public JobSchedulerService(ISchedulerFactory schedulerFactory)
    {
        _schedulerFactory = schedulerFactory;
    }

    public async Task ScheduleAsync(ScheduledJob job)
    {
        if (!job.Enabled) return;

        var hasWatch = job.WatchSchedule?.Phases.Count > 0;
        var hasCron  = !string.IsNullOrWhiteSpace(job.CronExpression);
        if (!hasWatch && !hasCron) return;

        var scheduler = await _schedulerFactory.GetScheduler();
        var jobKey = new JobKey(job.Id, "pipeline");

        if (await scheduler.CheckExists(jobKey))
            await scheduler.DeleteJob(jobKey);

        if (hasWatch)
            await ScheduleWatchWindowAsync(scheduler, job, jobKey);
        else
            await ScheduleCronAsync(scheduler, job, jobKey);
    }

    public async Task UnscheduleAsync(string jobId)
    {
        var scheduler = await _schedulerFactory.GetScheduler();
        var jobKey = new JobKey(jobId, "pipeline");
        if (await scheduler.CheckExists(jobKey))
            await scheduler.DeleteJob(jobKey);
    }

    public async Task TriggerNowAsync(string jobId)
    {
        var scheduler = await _schedulerFactory.GetScheduler();
        var jobKey = new JobKey(jobId, "pipeline");

        if (!await scheduler.CheckExists(jobKey))
        {
            // No scheduled trigger — add a durable job and fire once
            var jobDetail = JobBuilder.Create<PipelineJob>()
                .WithIdentity(jobKey)
                .UsingJobData("jobId", jobId)
                .StoreDurably()
                .Build();
            await scheduler.AddJob(jobDetail, replace: true);
        }

        await scheduler.TriggerJob(jobKey);
    }

    public async Task LoadAllAsync(IJobRepository repository)
    {
        var jobs = await repository.GetAllJobsAsync();
        foreach (var job in jobs.Where(j => j.Enabled &&
            (!string.IsNullOrWhiteSpace(j.CronExpression) || j.WatchSchedule?.Phases.Count > 0)))
            await ScheduleAsync(job);
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    private static async Task ScheduleCronAsync(IScheduler scheduler, ScheduledJob job, JobKey jobKey)
    {
        var jobDetail = JobBuilder.Create<PipelineJob>()
            .WithIdentity(jobKey)
            .UsingJobData("jobId", job.Id)
            .Build();

        // User provides standard 5-field cron; Quartz needs 6-field with seconds prepended.
        // Quartz also forbids both day-of-month and day-of-week being '*' — one must be '?'.
        var quartzCron = ToQuartzCron(job.CronExpression!);

        var trigger = TriggerBuilder.Create()
            .WithIdentity($"{job.Id}-trigger", "pipeline")
            .WithCronSchedule(quartzCron)
            .Build();

        await scheduler.ScheduleJob(jobDetail, trigger);
    }

    // Each WatchSchedule phase becomes its own Quartz DailyTimeInterval trigger.
    // All triggers share the same durable job, so DeleteJob removes all of them atomically.
    private static async Task ScheduleWatchWindowAsync(IScheduler scheduler, ScheduledJob job, JobKey jobKey)
    {
        var jobDetail = JobBuilder.Create<PipelineJob>()
            .WithIdentity(jobKey)
            .UsingJobData("jobId", job.Id)
            .StoreDurably()
            .Build();

        await scheduler.AddJob(jobDetail, replace: true);

        for (int i = 0; i < job.WatchSchedule!.Phases.Count; i++)
        {
            var phase = job.WatchSchedule.Phases[i];
            var days = phase.DaysOfWeek
                .Select(d => Enum.Parse<DayOfWeek>(d, ignoreCase: true))
                .ToArray();

            var trigger = TriggerBuilder.Create()
                .WithIdentity($"{job.Id}-phase-{i}", "pipeline")
                .ForJob(jobKey)
                .WithDailyTimeIntervalSchedule(s =>
                {
                    s.WithIntervalInMinutes(phase.IntervalMinutes)
                     .StartingDailyAt(TimeOfDay.HourAndMinuteOfDay(phase.WindowStart.Hour, phase.WindowStart.Minute))
                     .EndingDailyAt(TimeOfDay.HourAndMinuteOfDay(phase.WindowEnd.Hour, phase.WindowEnd.Minute));
                    if (days.Length > 0)
                        s.OnDaysOfTheWeek(days);
                })
                .Build();

            await scheduler.ScheduleJob(trigger);
        }
    }

    // Converts standard 5-field POSIX cron (min hour dom month dow)
    // to Quartz 6-field format (sec min hour dom month dow).
    // Quartz forbids both dom and dow being '*'; one must be '?'.
    // Convention: if dow is '*' (unspecified), replace with '?'.
    //             if dom is '*' and dow is specified, replace dom with '?'.
    private static string ToQuartzCron(string cron)
    {
        var parts = cron.Trim().Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length != 5)
            throw new ArgumentException($"Expected 5-field cron expression, got: {cron}");

        var min   = parts[0];
        var hour  = parts[1];
        var dom   = parts[2];
        var month = parts[3];
        var dow   = parts[4];

        // If both are wildcards, unspecify dow
        if (dom == "*" && (dow == "*" || dow == "?"))
        {
            dow = "?";
        }
        // If a specific dow is given, unspecify dom
        else if (dom == "*" && dow != "*" && dow != "?")
        {
            dom = "?";
        }
        // If a specific dom is given, unspecify dow
        else if (dom != "*" && dom != "?" && (dow == "*" || dow == "?"))
        {
            dow = "?";
        }

        return $"0 {min} {hour} {dom} {month} {dow}";
    }
}
