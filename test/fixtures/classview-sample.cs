using System;
// class Fake {}
namespace Shop.Core;

/// <summary>An order</summary>
[Serializable]
public partial class Order : EntityBase, IComparable<Order>, IDisposable
{
    public const int MaxLines = 100;
    private readonly List<OrderLine> _lines = new() { };
    private static int s_count, s_other = 3;
    public event EventHandler? Changed;
    public string Name { get; set; } = "x {not a brace}";
    public decimal Total => _lines.Sum(l => l.Price);
    public int this[int index] => index;
    public Order() : base() { s_count++; }
    public Order(string name) { Name = name; var s = $"a{name}b {{"; }
    public void Add(OrderLine line, int qty = 1) { if (qty > 0) { _lines.Add(line); } }
    public async Task<bool> SaveAsync<T>(T ctx, CancellationToken ct = default) where T : class { await Task.Delay(1); return true; }
    protected virtual void OnChanged() => Changed?.Invoke(this, EventArgs.Empty);
    public int CompareTo(Order? other) => 0;
    public static Order operator +(Order a, Order b) => a;
    public void Dispose() { }
    private Func<int, int> _square = x => { return x * x; };
    ~Order() { }

    public enum Status { New = 1, [Obsolete] Paid, Shipped }
    private class Nested { public int Value; }
}
public interface IRepo<T> where T : class
{
    T? Find(int id);
    IEnumerable<T> All { get; }
}
public record Person(string First, string Last);
public record struct Point(int X, int Y) { public double Len => Math.Sqrt(X * X + Y * Y); }
public delegate void OrderHandler(Order order, string why);
public struct Money { public decimal Amount; public string Currency { get; init; } }
