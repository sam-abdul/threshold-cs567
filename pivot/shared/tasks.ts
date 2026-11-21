// Study tasks. All content is original to this project (no Drona or course labs).
// Tasks A and B are matched: same structure, same three seeded runtime errors
// (IndexError from an off-by-one loop, KeyError from a missing dictionary key,
// TypeError from joining a string and an integer), different cover stories.
// Each task has a shorter transfer item with the same three bug types, which
// participants complete with the tutor turned off (primary outcome).

export interface Check {
  name: string;
  bug: "KeyError" | "IndexError" | "TypeError"; // the seeded bug this check covers
  code: string; // Python run in the student's namespace; passes if no exception
}

export interface Task {
  id: string;
  title: string;
  phase: "task" | "transfer";
  prompt: string;
  starterCode: string;
  checks: Check[];
  timeLimitSec: number;
}

export const TASKS: Record<string, Task> = {
  A: {
    id: "A",
    title: "Café order summary",
    phase: "task",
    timeLimitSec: 20 * 60,
    prompt:
      "A café wants a short summary of each order. Fix the program so that " +
      "count_items returns how many of each drink was ordered, total_cost adds up " +
      "the price of every drink, and receipt_line returns text like \"Ana owes $9\". " +
      "Press Run to try your code. All three checks should pass.",
    starterCode: `MENU = {"latte": 4, "mocha": 5, "tea": 3}


def count_items(order):
    """Return a dict mapping each drink to how many times it was ordered."""
    counts = {}
    for item in order:
        counts[item] = counts[item] + 1
    return counts


def total_cost(order):
    """Return the total price of every drink in the order."""
    total = 0
    for i in range(len(order) + 1):
        total = total + MENU[order[i]]
    return total


def receipt_line(name, total):
    """Return a line like 'Ana owes $9'."""
    return name + " owes $" + total


def main():
    order = ["latte", "tea", "latte"]
    print("Counts:", count_items(order))
    total = total_cost(order)
    print(receipt_line("Ana", total))


main()
`,
    checks: [
      { name: "count_items counts each drink", bug: "KeyError", code: `assert count_items(["tea", "tea", "mocha"]) == {"tea": 2, "mocha": 1}` },
      { name: "total_cost adds every price", bug: "IndexError", code: `assert total_cost(["latte", "tea"]) == 7` },
      { name: "receipt_line builds the sentence", bug: "TypeError", code: `assert receipt_line("Ana", 9) == "Ana owes $9"` },
    ],
  },

  B: {
    id: "B",
    title: "Library late fees",
    phase: "task",
    timeLimitSec: 20 * 60,
    prompt:
      "A library wants to tell borrowers what they owe. Fix the program so that " +
      "count_types returns how many of each item type was borrowed, total_fee adds " +
      "each item's daily fee times the days late, and notice returns text like " +
      "\"Ana owes $6 in late fees\". Press Run to try your code. All three checks should pass.",
    starterCode: `DAILY_FEE = {"book": 1, "dvd": 2, "laptop": 5}


def count_types(loans):
    """Return a dict mapping each item type to how many were borrowed."""
    counts = {}
    for kind in loans:
        counts[kind] = counts[kind] + 1
    return counts


def total_fee(loans, days_late):
    """Return the daily fee of every item times days_late, added up."""
    total = 0
    for i in range(len(loans) + 1):
        total = total + DAILY_FEE[loans[i]] * days_late
    return total


def notice(name, fee):
    """Return a line like 'Ana owes $6 in late fees'."""
    return name + " owes $" + fee + " in late fees"


def main():
    loans = ["book", "dvd", "book"]
    print("Types:", count_types(loans))
    fee = total_fee(loans, 2)
    print(notice("Ana", fee))


main()
`,
    checks: [
      { name: "count_types counts each type", bug: "KeyError", code: `assert count_types(["dvd", "dvd", "book"]) == {"dvd": 2, "book": 1}` },
      { name: "total_fee adds every fee", bug: "IndexError", code: `assert total_fee(["book", "dvd"], 3) == 9` },
      { name: "notice builds the sentence", bug: "TypeError", code: `assert notice("Ana", 6) == "Ana owes $6 in late fees"` },
    ],
  },

  "A-transfer": {
    id: "A-transfer",
    title: "Step counter",
    phase: "transfer",
    timeLimitSec: 7 * 60,
    prompt:
      "Fix this short program on your own; the tutor is turned off for this part. " +
      "average_steps should return the average of a list, goal_for should look up " +
      "the goal for a day such as \"mon\", and summary should return text like " +
      "\"Ana walked 5000 steps\".",
    starterCode: `STEP_GOALS = {"mon": 8000, "tue": 6000}


def average_steps(days):
    total = 0
    for i in range(1, len(days) + 1):
        total = total + days[i]
    return total / len(days)


def goal_for(day):
    return STEP_GOALS[day.upper()]


def summary(name, steps):
    return name + " walked " + steps + " steps"


print(average_steps([4000, 6000, 8000]))
print(goal_for("mon"))
print(summary("Ana", 5000))
`,
    checks: [
      { name: "average_steps averages every day", bug: "IndexError", code: `assert average_steps([4000, 6000, 8000]) == 6000` },
      { name: "goal_for finds the goal", bug: "KeyError", code: `assert goal_for("tue") == 6000` },
      { name: "summary builds the sentence", bug: "TypeError", code: `assert summary("Ana", 5000) == "Ana walked 5000 steps"` },
    ],
  },

  "B-transfer": {
    id: "B-transfer",
    title: "Plant watering",
    phase: "transfer",
    timeLimitSec: 7 * 60,
    prompt:
      "Fix this short program on your own; the tutor is turned off for this part. " +
      "average_height should return the average of a list, water_for should look up " +
      "how much water a plant such as \"fern\" needs, and label should return text " +
      "like \"Fern needs 200 ml\".",
    starterCode: `WATER_ML = {"fern": 200, "cactus": 50}


def average_height(heights):
    total = 0
    for i in range(1, len(heights) + 1):
        total = total + heights[i]
    return total / len(heights)


def water_for(plant):
    return WATER_ML[plant.upper()]


def label(name, ml):
    return name + " needs " + ml + " ml"


print(average_height([10, 20, 30]))
print(water_for("fern"))
print(label("Fern", 200))
`,
    checks: [
      { name: "average_height averages every plant", bug: "IndexError", code: `assert average_height([10, 20, 30]) == 20` },
      { name: "water_for finds the amount", bug: "KeyError", code: `assert water_for("cactus") == 50` },
      { name: "label builds the sentence", bug: "TypeError", code: `assert label("Fern", 200) == "Fern needs 200 ml"` },
    ],
  },
};

// The four counterbalancing sequences (paper, Section 4.2). The "Café pair" is Task A
// and its transfer item (step counter); the "Library pair" is Task B and its transfer
// item (plant watering). Each label says which pair comes first and which tutor each gets.
export interface Block {
  condition: "proactive" | "on-request";
  taskId: "A" | "B";
}

export const SEQUENCES: Record<string, { label: string; blocks: [Block, Block] }> = {
  "1": { label: "Café (proactive), then Library (on-request)", blocks: [{ condition: "proactive", taskId: "A" }, { condition: "on-request", taskId: "B" }] },
  "2": { label: "Library (proactive), then Café (on-request)", blocks: [{ condition: "proactive", taskId: "B" }, { condition: "on-request", taskId: "A" }] },
  "3": { label: "Café (on-request), then Library (proactive)", blocks: [{ condition: "on-request", taskId: "A" }, { condition: "proactive", taskId: "B" }] },
  "4": { label: "Library (on-request), then Café (proactive)", blocks: [{ condition: "on-request", taskId: "B" }, { condition: "proactive", taskId: "A" }] },
};
