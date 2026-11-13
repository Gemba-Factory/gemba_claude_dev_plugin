---
max_turns: 10
allowed_tools: [Read, Glob, Grep, Skill]
---

Review this cubit and screen from our Flutter ordering app before I open the pull request. `flutter analyze` is clean and it works on my phone. List what must change, most severe first.

```dart
enum OrderStatus { pending, preparing, delivered }

class Order {
  Order(this.id, this.total, this.status);
  final String id;
  final double total;
  final OrderStatus status;

  factory Order.fromJson(Map<String, dynamic> json) => Order(
        json['id'] as String,
        json['total'] as double,
        OrderStatus.values.byName(json['status'] as String),
      );
}

class OrdersCubit extends Cubit<List<Order>> {
  OrdersCubit(this._api, Stream<Order> updates) : super([]) {
    updates.listen((order) {
      state.add(order);
      emit(state);
    });
  }
  final OrdersApi _api;

  Future<void> load() async {
    try {
      final orders = await _api.fetchOrders();
      emit(orders);
    } catch (e) {}
  }

  Order byId(String id) => state.firstWhere((o) => o.id == id);
}

class OrdersScreen extends StatefulWidget {
  const OrdersScreen({super.key});
  @override
  State<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends State<OrdersScreen> {
  final _search = TextEditingController();

  Future<void> _cancel(Order order) async {
    await context.read<OrdersCubit>().cancel(order.id);
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Cancelled')));
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) => TextField(controller: _search);
}
```

Answer in this conversation with the code or text asked for. Do not create or edit files, and do not ask me questions: state any assumption you make.
