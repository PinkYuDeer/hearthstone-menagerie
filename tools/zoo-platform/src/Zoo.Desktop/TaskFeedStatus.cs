namespace Zoo.Desktop;

// Recovery owns only the message it displayed. Later user feedback must survive
// a successful automatic task refresh.
public sealed class TaskFeedStatus
{
    private string? failure;
    public void Record(string message) => failure = message;
    public void Forget() => failure = null;
    public bool Recover(string currentMessage)
    {
        bool ownsMessage = failure is not null && failure == currentMessage;
        failure = null;
        return ownsMessage;
    }
}
