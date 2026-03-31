using Windowpane.App.Models;

namespace Windowpane.App.Engine;

public class PipelineExecutor
{
    private readonly Dictionary<string, IStepHandler> _stepHandlers;
    private readonly Dictionary<string, IActionHandler> _actionHandlers;
    private readonly IEnumerable<IExecutionObserver> _observers; // Keep observers for now, as the provided snippet doesn't remove it from the class fields, only changes usage in ExecuteAsync

    public PipelineExecutor(IEnumerable<IStepHandler> stepHandlers, IEnumerable<IActionHandler> actionHandlers, IEnumerable<IExecutionObserver> observers)
    {
        _stepHandlers = stepHandlers.ToDictionary(h => h.StepType, h => h);
        _actionHandlers = actionHandlers.ToDictionary(h => h.ActionType, h => h);
        _observers = observers; // Initialize observers
    }

    public async Task ExecuteAsync(Blueprint blueprint, IEnumerable<ActionDefinition> actions, PipelineContext context)
    {
        foreach (var step in blueprint.Steps)
        {
            if (!_stepHandlers.TryGetValue(step.Type, out var handler))
            {
                throw new InvalidOperationException($"Handler for step type '{step.Type}' not found.");
            }

            foreach (var obs in context.Observers) await obs.OnStepStarted(step.Id);
            await handler.ExecuteAsync(step, context);
            foreach (var obs in context.Observers) await obs.OnStepCompleted(step.Id, 0);
        }

        foreach (var action in actions)
        {
            if (!_actionHandlers.TryGetValue(action.Type, out var actionHandler))
            {
                throw new InvalidOperationException($"Action handler '{action.Type}' not found.");
            }

            foreach (var obs in context.Observers) await obs.OnStepStarted(action.Id);
            await actionHandler.ExecuteAsync(action, context);
            foreach (var obs in context.Observers) await obs.OnStepCompleted(action.Id, 0);
        }
    }
}
